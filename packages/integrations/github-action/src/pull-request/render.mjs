// The pull request comparison's render job (.github/workflows/pull-request.yml), which has no token: compares each
// projection's saved extractions from the two artifacts the resolve job downloaded (the base branch's and the pull
// request's merge commit's) with `projections compare --before-extraction --after-extraction`, and draws each one
// the pull request changes, light and dark, with its real renderer in the browser's sandbox. A custom renderer draws
// from the base branch's artifact unless the pull request leaves it unchanged or head-renderers opts in. It extracts
// nothing and needs no repository; it writes the images, each comparison and comparison.json for the publish job.
import {spawnSync} from 'node:child_process'
import {appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {sha256, snapshotNotes} from '../lib.mjs'
import {documentBundle, projectPath} from '../renderer-bundle.mjs'
import {
  artifactManifest,
  changeCounts,
  comparisonIndex,
  imageName,
  maxChangeText,
  maxDrawn,
  notable,
  planFile,
  projectionPlan,
  redefined,
  rendererChoice,
  themes,
} from './lib.mjs'

const environment = process.env
const output = (name, value) => {
  if (environment.GITHUB_OUTPUT) appendFileSync(environment.GITHUB_OUTPUT, `${name}=${value}\n`)
}
const inputs = environment.PROJECTIONS_INPUTS
const temporary = environment.RUNNER_TEMP
if (!inputs || !temporary) throw new Error('PROJECTIONS_INPUTS and RUNNER_TEMP must be set')
const plan = JSON.parse(readFileSync(path.join(inputs, planFile), 'utf8'))
const cli = path.join(inputs, 'cli', process.platform === 'win32' ? 'projections.exe' : 'projections')
if (process.platform !== 'win32') chmodSync(cli, 0o755)

const out = path.join(temporary, 'projections-pull-request')
rmSync(out, {recursive: true, force: true})
mkdirSync(path.join(out, 'comparisons'), {recursive: true})
// The CLI runs outside any repository, so it reads nothing but the files it is given.
const work = mkdtempSync(path.join(tmpdir(), 'projections-compare-'))
const documentPath = /^projections\/[a-zA-Z0-9][\w.-]{0,99}\.json$/u
const rendererPath = /^renderers\/[a-zA-Z0-9][\w.-]{0,99}\/(?:index\.html|renderer\.json)$/u

const load = side => {
  const file = path.join(inputs, side, artifactManifest)
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined
}
const headManifest = load('head')
const baseManifest = plan.base.missing ? undefined : load('base')
const entries = manifest => new Map((manifest?.projections ?? []).map(entry => [entry.id, entry]))
const [heads, bases] = [entries(headManifest), entries(baseManifest)]

/** A side's saved document for a projection, its bytes checked against the manifest. */
function documentFile(side, entry) {
  if (!documentPath.test(entry.path ?? '')) throw new Error(`The ${side} artifact lists ${entry.id}'s document at ${entry.path}`)
  const file = path.join(inputs, side, ...entry.path.split('/'))
  if (sha256(readFileSync(file)) !== entry.sha256) throw new Error(`The ${side} artifact's ${entry.path} doesn't match its manifest`)
  return file
}

/** The CLI's own error line, without its prefix. */
function failure(result) {
  const lines = (result.stderr || `exit status ${result.status}`).trim().split(/\r?\n/u)
  return (lines.findLast(line => /^projections: (?!(?:note|warning): )/u.test(line)) ?? lines.at(-1)).replace(/^projections: /u, '')
}

/**
 * A folder laid out as .github/projections holding the bundle `side`'s artifact packaged for a projection, at the
 * path the drawn document's definition names, for `--projections`.
 */
function rendererFolder(id, side, entry, bundle) {
  const relative = projectPath(bundle)
  if (!relative) return undefined
  const folder = path.join(work, 'renderers', `${id}-${side}`)
  const directory = path.join(folder, ...relative.split('/'))
  mkdirSync(directory, {recursive: true})
  for (const file of entry.renderer.files) {
    if (!rendererPath.test(file.path)) throw new Error(`The ${side} artifact lists ${id}'s renderer at ${file.path}`)
    const bytes = readFileSync(path.join(inputs, side, ...file.path.split('/')))
    if (sha256(bytes) !== file.sha256) throw new Error(`The ${side} artifact's ${file.path} doesn't match its manifest`)
    writeFileSync(path.join(directory, file.path.split('/').at(-1)), bytes)
  }
  return folder
}

/** Draws `document` light and dark into the output directory: its images, the CLI's text and notes. */
function draw(id, document, head, base) {
  const notes = []
  const bundle = documentBundle(JSON.parse(readFileSync(document, 'utf8')))
  const choice = rendererChoice(Boolean(bundle), head, base, plan.headRenderers)
  if (choice.note) notes.push(choice.note)
  const sides = {base: ['base', base], head: ['head', head]}
  const folder = choice.source === 'built-in' ? undefined : rendererFolder(id, ...sides[choice.source], bundle)
  const images = []
  let text
  for (const theme of themes) {
    const name = imageName(id, theme)
    // Never --trust or --browser-no-sandbox: renderer code draws in the browser's sandbox.
    const args = ['show', '--from', document, '--png', path.join(out, name), '--theme', theme, ...(folder ? ['--projections', folder] : [])]
    console.log(`projections ${args.join(' ')}`)
    const result = spawnSync(cli, args, {cwd: work, encoding: 'utf8', env: {...environment, NO_COLOR: '1'}})
    if (result.error) throw result.error
    if (result.stderr) process.stderr.write(result.stderr)
    if (result.status !== 0) {
      const message = failure(result)
      console.log(`::warning title=Projection ${id}::Couldn't draw it (${theme}): ${message}`)
      notes.push(`Couldn't draw it: ${message}`)
      break
    }
    for (const note of snapshotNotes(result.stderr)) {
      if (note.severity === 'warning') console.log(`::warning title=Projection ${id}::${note.message}`)
      // The renderer choice's note says why the built-in renderer stood in; the sandbox is the runner's own business.
      if (!/uses the built-in renderer|sandbox is off/u.test(note.message) && !notes.includes(note.message)) notes.push(note.message)
    }
    text ??= result.stdout.trim()
    images.push({theme, path: name, sha256: sha256(readFileSync(path.join(out, name)))})
  }
  return {images, text, notes}
}

/**
 * The CLI's account of a comparison from its count of changes on (`3 changes in 1 step: …` and each step), without
 * the lines before it, which name the projection, the commits and the definition the comment already shows.
 */
function changeList(text) {
  const lines = text.split(/\r?\n/u)
  const start = lines.findIndex(line => /^\d+ changes? in \d+ steps?/u.test(line))
  return lines.slice(Math.max(start, 0)).join('\n').trim()
}

const projections = []
const ids = plan.base.missing ? [] : [...new Set([...heads.keys(), ...bases.keys()])].toSorted()
let drawn = 0
for (const id of ids) {
  const head = heads.get(id)
  const base = bases.get(id)
  const decision = projectionPlan(base, head)
  const projection = {id, status: decision.status, notable: Boolean(decision.notable)}
  const headDocument = head?.status === 'extracted' ? documentFile('head', head) : undefined
  const titled = headDocument ?? (base?.status === 'extracted' ? documentFile('base', base) : undefined)
  const title = titled ? JSON.parse(readFileSync(titled, 'utf8')).projection?.title : (head ?? base)?.title
  if (typeof title === 'string' && title) projection.title = title.slice(0, 200)
  if (decision.status === 'failed') projection.message = String(head.diagnostics?.[0]?.message ?? '').slice(0, 500)
  let drawing = decision.draw === 'head' ? headDocument : undefined
  if (decision.status === 'compare') {
    const comparison = path.join(out, 'comparisons', `${id}.json`)
    const args = [
      'compare',
      '--before-extraction',
      documentFile('base', base),
      '--after-extraction',
      headDocument,
      '--json',
      '--output',
      comparison,
    ]
    console.log(`projections ${args.join(' ')}`)
    const result = spawnSync(cli, args, {cwd: work, encoding: 'utf8'})
    if (result.error) throw result.error
    if (result.status !== 0 || !existsSync(comparison)) {
      const message = failure(result)
      Object.assign(projection, redefined(message) ? {status: 'redefined', notable: true} : {status: 'error', notable: true, message})
      if (redefined(message)) drawing = headDocument
    } else {
      const counts = changeCounts(JSON.parse(readFileSync(comparison, 'utf8')))
      const changed = counts.added + counts.removed + counts.modified > 0
      Object.assign(projection, changed ? {status: 'changed', notable: true, counts} : {status: 'unchanged'})
      if (changed) drawing = comparison
      else rmSync(comparison)
    }
  }
  if (drawing && drawn < maxDrawn) {
    drawn++
    const {images, text, notes} = draw(id, drawing, head, base)
    if (images.length) projection.images = images
    if (text && projection.status === 'changed') projection.text = changeList(text).slice(0, maxChangeText)
    if (notes.length) projection.notes = notes
  } else if (drawing) projection.notes = [`Not drawn: at most ${maxDrawn} projections are.`]
  projections.push(projection)
}

const index = {
  format: 'projections.pull-request-comparison',
  version: 0,
  repository: plan.repository,
  number: plan.number,
  base: plan.base,
  head: plan.head,
  cli: plan.cli,
  notes: plan.notes ?? [],
  projections,
}
writeFileSync(path.join(out, comparisonIndex), `${JSON.stringify(index, null, 2)}\n`)
rmSync(work, {recursive: true, force: true})
const affected = projections.filter(projection => projection.notable).length
console.log(
  plan.base.missing
    ? `Not compared: ${plan.base.missing}`
    : `Pull request #${plan.number} affects ${affected} of ${projections.length} projections`,
)
output('directory', out)
output('notable', notable(index))
