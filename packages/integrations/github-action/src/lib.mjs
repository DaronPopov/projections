// Pure helpers for the Projections GitHub Action. No dependencies; Node 20 or later.
import {createHash} from 'node:crypto'
import {extractionPresence, extractionSize} from './presence.mjs'
import {proseSpans} from './prose.mjs'
import {verificationMarkdown, withVerification} from './verification.mjs'

export const artifactManifest = 'projections.artifact.json'
export const commentMarker = '<!-- projections:sticky-comment -->'
export const maxProjections = 60
// As the CLI reads a saved document back.
export const maxDocumentBytes = 320 * 1024 * 1024
const projectionId = /^[a-zA-Z0-9][\w.-]{0,99}$/u
const commitSha = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u
/** The diagnostic the CLI reports when a definition's build outputs aren't on disk: nothing in this job produced them. */
export const buildOutputsUnavailable = 'BUILD_OUTPUTS_UNAVAILABLE'

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
/**
 * A step output as `$GITHUB_OUTPUT` reads it. A value with a line break goes between `delimiter` lines (pass a random
 * one), so its lines can't set other outputs.
 */
export function githubOutput(name, value, delimiter) {
  const text = String(value)
  if (!/[\r\n]/u.test(text)) return `${name}=${text}\n`
  if (text.includes(delimiter)) throw new Error(`The ${name} output contains its own delimiter`)
  return `${name}<<${delimiter}\n${text}\n${delimiter}\n`
}
export {expectedDigest, isMajorTag, newestInMajor, releaseAsset, releaseTag} from './release.mjs'
export {extractionPresence} from './presence.mjs'

/**
 * What a workflow event asks the Action to project: the commit the job checked out, `sha` (`GITHUB_SHA`; on a pull
 * request, GitHub's merge commit). Only `pull_request` and `push` are supported: `pull_request_target` would run pull
 * request code with the base repository's secrets.
 * @param {string | undefined} eventName
 * @param {any} event
 * @param {string | undefined} ref
 * @param {{sha?: string}} [options]
 */
export function eventSubject(eventName, event, ref, {sha} = {}) {
  if (eventName === 'pull_request') {
    const pull = event?.pull_request
    const base = pull?.base?.sha
    const head = pull?.head?.sha
    if (!Number.isSafeInteger(pull?.number) || pull.number < 1 || !commitSha.test(base ?? '') || !commitSha.test(head ?? '')) {
      throw new Error('The pull_request event has no pull request number, base or head commit')
    }
    if (!commitSha.test(sha ?? '')) throw new Error('GITHUB_SHA does not name the commit the job checked out')
    return {kind: 'pull-request', number: pull.number, base, head, revision: sha}
  }
  if (eventName === 'push') {
    const revision = event?.after
    if (!commitSha.test(revision ?? '') || /^0+$/u.test(revision)) throw new Error('The push event has no commit (was a branch deleted?)')
    // eslint-disable-next-line no-control-regex -- Refs never contain control characters.
    if (!/^refs\/(?:heads|tags)\/[^\u0000-\u001f\u007f]{1,250}$/u.test(ref ?? '')) throw new Error(`Unsupported push ref ${ref}`)
    return {kind: 'push', ref, revision}
  }
  throw new Error(
    `Projections runs on pull_request and push events, not ${eventName}. pull_request_target is refused because it would run pull request code with the base repository's secrets.`,
  )
}

/**
 * The CLI arguments for a subject, as argv (never a shell string): every projection of the commit the job checked
 * out, extracted in place (`--in-place`), so extractors read what the job installed and built, and, with `sarif`, its
 * structural verification written there as SARIF.
 */
export function cliArguments(subject, {trust, output, sarif}) {
  return [
    'show',
    '--all',
    subject.revision,
    '--json',
    '--output',
    output,
    ...(trust ? ['--trust'] : []),
    '--in-place',
    ...(sarif ? ['--sarif', sarif] : []),
  ]
}

/**
 * Whether this run uploads its structural verification to code scanning: when the `sarif` input asks, except from a
 * pull request from a fork, whose token can't upload. (The Action runs on push and pull_request only: `eventSubject`
 * refuses the rest, merge groups included.) `repository` is the workflow's (`GITHUB_REPOSITORY`).
 */
export function uploadsSarif(requested, eventName, event, repository) {
  if (!requested) return false
  return eventName !== 'pull_request' || event?.pull_request?.head?.repo?.full_name === repository
}

const truncate = (value, length) => (value.length <= length ? value : `${value.slice(0, length - 1)}…`)
function diagnostics(values) {
  const list = (Array.isArray(values) ? values : []).slice(0, 20).map(value => ({
    severity: value?.severity === 'warning' ? 'warning' : 'error',
    code: truncate(String(value?.code || 'RUNNER_ERROR'), 100),
    path: truncate(String(value?.path ?? ''), 1024),
    message: truncate(String(value?.message || 'The projection failed'), 4096),
  }))
  return list.length ? list : [{severity: 'error', code: 'RUNNER_ERROR', path: '', message: 'The projection failed'}]
}
function notices(values) {
  const list = Array.isArray(values)
    ? values
        .filter(value => typeof value === 'string' && value)
        .slice(0, 20)
        .map(value => truncate(value, 4096))
    : []
  return list.length ? {notices: list} : {}
}

/** @typedef {import('@githubnext/projections-schemas').CliBatch} CliBatch */

/**
 * The CLI's `projections.batch` document for `operation` (`cli/batch/v0.json`), typed once its envelope checks out.
 * `splitBatch` checks each result again as it splits it.
 * @param {unknown} value
 * @param {CliBatch['operation']} operation
 * @returns {CliBatch}
 */
function decodeBatch(value, operation) {
  const batch = /** @type {Partial<CliBatch> | null} */ (value)
  if (batch?.format !== 'projections.batch' || batch.version !== 0 || batch.operation !== operation || !Array.isArray(batch.results)) {
    throw new Error(`The CLI did not produce a ${operation} batch document`)
  }
  return /** @type {CliBatch} */ (batch)
}

/**
 * Splits a CLI batch document into one file per projection plus the artifact
 * manifest. Returns the files to write, relative to the artifact root.
 * @param {unknown} parsed The batch document the CLI wrote, parsed.
 */
export function splitBatch(parsed, {subject, repository, run, cli, action, trust}) {
  const batch = decodeBatch(parsed, 'show')
  if (batch.results.length > maxProjections) {
    throw new Error(`At most ${maxProjections} projections fit in one artifact; this run produced ${batch.results.length}`)
  }
  const files = new Map()
  const projections = []
  for (const item of batch.results) {
    const id = item?.id
    if (typeof id !== 'string' || !projectionId.test(id) || projections.some(value => value.id === id)) {
      throw new Error(`Invalid or duplicate projection ID ${JSON.stringify(id)}`)
    }
    if (item.status === 'error') {
      const title = item.definition?.title
      const found = diagnostics(item.diagnostics)
      projections.push({
        id,
        // Its build outputs aren't on disk: nothing in this job produced them, which isn't the extractor failing.
        status: found.every(diagnostic => diagnostic.code === buildOutputsUnavailable) ? 'not-produced' : 'error',
        ...(typeof title === 'string' && title ? {title: truncate(title, 200)} : {}),
        diagnostics: found,
        ...notices(item.notices),
      })
      continue
    }
    if (item.status !== 'extracted') throw new Error(`Unknown status ${item.status} for projection ${id}`)
    const document = item.extraction
    if (document?.format !== 'projections.extraction') throw new Error(`Projection ${id} has status extracted but no extraction document`)
    const bytes = Buffer.from(`${JSON.stringify(document)}\n`)
    if (bytes.length > maxDocumentBytes) throw new Error(`Projection ${id}'s document exceeds ${maxDocumentBytes} bytes`)
    const path = `projections/${id}.json`
    files.set(path, bytes)
    const verification = withVerification(id, item, files)
    projections.push({id, status: item.status, path, sha256: sha256(bytes), ...notices(item.notices), ...verification})
  }
  const manifest = {
    format: 'projections.artifact',
    version: 0,
    protocolVersion: 0,
    producer: {cli: truncate(cli, 100), ...(action ? {action: truncate(action, 200)} : {})},
    repository: {provider: 'github', id: repository.id, owner: repository.owner, name: repository.name},
    run: {id: run.id, attempt: run.attempt},
    subject:
      subject.kind === 'push'
        ? {kind: 'push', ref: subject.ref, revision: subject.revision}
        : {kind: 'pull-request', number: subject.number, base: subject.base, head: subject.head, revision: subject.revision},
    trust: Boolean(trust),
    projections,
  }
  files.set(artifactManifest, Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`))
  return {manifest, files}
}

/** GitHub's limits: a job summary's step output is at most 1 MiB, a comment at most 65,536 characters. */
export const summaryLimit = 900 * 1024
export const commentLimit = 60000

// Repository text (titles, labels, summaries, diagnostics) is untrusted: it is escaped so it can't add markup,
// links or images, and a word joiner after each @ keeps it from mentioning anyone.
const unmention = value => String(value ?? '').replaceAll('@', '@\u2060')
const collapsed = value =>
  String(value ?? '')
    .replaceAll(/\s+/gu, ' ')
    .trim()
const oneLine = value => collapsed(unmention(value))
/** Text, already on one line, as inline Markdown that adds no markup. */
const escaped = text => text.replaceAll(/[\\\x60*_{}[\]<>()#+!|~]/gu, '\\$&').replaceAll('&', '&amp;')
/** Inline Markdown text. */
const plain = value => escaped(oneLine(value))
/** Prose spans with each run of adjacent code spans joined into one. */
const joinedCode = spans =>
  spans.reduce((joined, span) => {
    const last = joined.at(-1)
    if (last?.code && span.code) last.text += span.text
    else joined.push({...span})
    return joined
  }, [])
/**
 * Prose (text the CLI writes, which marks inline code with backticks) as inline Markdown: its code as code spans, the
 * rest escaped as `plain` escapes it, so the backticks format code rather than show. Adjacent code runs become one
 * span: two spans side by side would run their fences together, and a backtick inside one could close the other.
 */
const prose = value =>
  joinedCode(proseSpans(collapsed(value)))
    .map(span => (span.code ? code(span.text) : escaped(unmention(span.text))))
    .join('')
/** HTML text, for <summary>. */
const html = value =>
  oneLine(value).replaceAll(/[&<>"']/gu, character => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[character])
/** A code span holding any text. */
function code(value) {
  const text = oneLine(value) || ' '
  const fence = '`'.repeat(Math.max(0, ...(text.match(/\x60+/gu) ?? []).map(run => run.length)) + 1)
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : ''
  return `${fence}${pad}${text}${pad}${fence}`
}
const count = (number, one, many) => `${number} ${number === 1 ? one : many}`
const short = sha => code(String(sha ?? '').slice(0, 7))

/** At most this many configuration files are named in a projection's details; the rest are counted. */
export const maxNamedConfiguration = 5

/**
 * The repository files that configured an extraction without being what it describes (`provenance.configuration`), such
 * as an OpenRewrite recipe, as a line of its details: a comparison with another commit's extraction says when they
 * changed, so a reviewer of a pull request that changes them knows to expect it. None for an extraction that records
 * none, or none that matched.
 */
export function configurationLine(document) {
  const files = (document?.provenance?.configuration?.files ?? []).map(file => file.path)
  if (!files.length) return []
  const named = files.slice(0, maxNamedConfiguration).map(code).join(', ')
  const more = files.length > maxNamedConfiguration ? ` and ${files.length - maxNamedConfiguration} more` : ''
  return [
    `- Configured by ${named}${more}: when a pull request changes ${files.length === 1 ? 'it' : 'them'}, a comparison says its changes may come from ${files.length === 1 ? 'it' : 'them'} rather than from the code.`,
  ]
}

/** A projection's one-line result and its details: an extraction's size, or why it failed or wasn't produced. */
function projectionDetails(entry, document) {
  if (entry.status === 'error' || entry.status === 'not-produced') {
    const lines = (entry.diagnostics ?? []).map(item => `- ${code(item.code)}: ${prose(item.message)}`)
    return {result: entry.status === 'error' ? 'failed' : 'not produced', lines}
  }
  const noticeLines = (entry.notices ?? []).map(notice => `> ${prose(notice)}`)
  const extraction = document?.extraction
  const size = !extraction ? 'extracted' : extractionPresence(extraction) === 'absent' ? 'not at this revision' : extractionSize(extraction)
  return {result: size, lines: [...noticeLines, ...configurationLine(document)]}
}

const statusText = {
  extracted: 'Extracted',
  'not-produced': 'Not produced',
  error: 'Failed',
}

/** The hosted view of this pull request or commit, only when an origin is configured. */
export function hostedLink(manifest, hostedUrl) {
  const origin = String(hostedUrl ?? '').trim()
  if (!origin) return undefined
  const url = new URL(origin)
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error(`hosted-url must be an http(s) origin, not ${origin}`)
  const {owner, name} = manifest.repository
  const subject = manifest.subject.kind === 'pull-request' ? `pull/${manifest.subject.number}` : `commit/${manifest.subject.revision}`
  return `${url.origin}${url.pathname.replace(/\/+$/u, '')}/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/${subject}`
}

/**
 * The run's projections in Markdown, for the job summary and the pull request comment: what was projected, a table
 * of results, then why each projection failed or wasn't produced, and how to compare them.
 * `documents` maps each projection ID to its document from the artifact. Details that don't fit `limit` bytes
 * are left out, with a note.
 */
/**
 * @param {any} manifest
 * @param {Map<string, any>} documents
 * @param {{hostedUrl?: string, artifactName?: string, snapshots?: any, limit?: number, verifications?: Map<string, any>}} [options]
 */
export function summaryMarkdown(manifest, documents, options = {}) {
  const {hostedUrl, artifactName = 'projections', snapshots, limit = summaryLimit, verifications = new Map()} = options
  const {subject} = manifest
  const counts = new Map()
  for (const projection of manifest.projections) counts.set(projection.status, (counts.get(projection.status) ?? 0) + 1)
  const tally =
    [...counts].map(([status, number]) => `${number} ${statusText[status].toLowerCase()}`).join(', ') || 'no projections defined'
  const details = manifest.projections.map(entry => ({entry, ...projectionDetails(entry, documents.get(entry.id))}))
  const link = hostedLink(manifest, hostedUrl)
  const head = [
    '### Projections',
    '',
    `${
      subject.kind === 'pull-request'
        ? `Projected ${short(subject.revision)} (the merge commit of pull request #${subject.number})`
        : `Projected ${short(subject.revision)} (${code(subject.ref)})`
    }: ${tally}.${link ? ` [View them on ${plain(new URL(link).host)}](${link}).` : ''}`,
    ...(details.length
      ? [
          '',
          '| Projection | Result |',
          '| --- | --- |',
          ...details.map(
            ({entry, result}) => `| ${code(entry.id)} | ${statusText[entry.status]}${entry.status === 'extracted' ? `: ${result}` : ''} |`,
          ),
        ]
      : [
          '',
          `Find the built-in projections that apply to this repository with ${code('projections explore')}, or make one with ${code('projections init <id>')}.`,
        ]),
    ...verificationMarkdown(manifest, verifications, {text: plain, prose, code}),
  ]
  const revision = subject.revision.slice(0, 12)
  const compare =
    subject.kind === 'pull-request'
      ? `To compare it with the base branch commit it merged into, run ${code(`git fetch origin ${subject.revision}`)} and ${code(`projections compare --ci --all ${revision}^1..${revision}`)} in a clone.`
      : `To compare it with its parent, run ${code(`projections compare --ci --all ${revision}^..${revision}`)} in a clone.`
  const tail = [
    ...(snapshots ? snapshotSection(snapshots.index, snapshots) : []),
    ...(manifest.projections.length
      ? [
          '',
          `${compare} It reuses this run's extractions and says if CI hasn't projected the other commit yet. To explore one projection, open its document (${code('projections/<id>.json')} in this run's ${code(artifactName)} artifact) with **Projections: Open Artifact…** in VS Code.`,
        ]
      : []),
    '',
    `<sub>Workflow run ${manifest.run.id}${manifest.trust ? ' · extractors that run repository code were trusted' : ''}.</sub>`,
  ]
  const size = lines => Buffer.byteLength(lines.join('\n')) + 1
  let budget = limit - size(head) - size(tail) - 200
  const body = []
  let omitted = 0
  for (const {entry, result, lines} of details) {
    if (!lines.length) continue
    const title = entry.title ?? documents.get(entry.id)?.projection?.title
    const block = [
      '',
      `<details><summary><strong>${html(title ?? entry.id)}</strong> (<code>${html(entry.id)}</code>): ${html(statusText[entry.status].toLowerCase())}${entry.status === 'extracted' ? `, ${html(result)}` : ''}</summary>`,
      '',
      ...lines,
      '',
      '</details>',
    ]
    if (size(block) > budget) {
      omitted++
      continue
    }
    budget -= size(block)
    body.push(...block)
  }
  if (omitted) body.push('', `The details of ${count(omitted, 'projection', 'projections')} didn't fit here.`)
  return [...head, ...body, ...tail].join('\n')
}

/** The sticky pull request comment: the same summary, with any snapshots. */
export function commentBody(manifest, documents, options = {}) {
  return `${commentMarker}\n${summaryMarkdown(manifest, documents, {...options, limit: commentLimit - commentMarker.length - 1})}`
}

export const snapshotIndex = 'snapshots.json'
export const maxSnapshots = 20
export const snapshotThemes = ['light', 'dark']

/** The projection IDs the `snapshots` input lists, separated by commas, spaces or newlines. */
export function snapshotIds(text) {
  const ids = [
    ...new Set(
      String(text ?? '')
        .split(/[\s,]+/u)
        .filter(Boolean),
    ),
  ]
  for (const id of ids) if (!projectionId.test(id)) throw new Error(`snapshots lists an invalid projection ID ${JSON.stringify(id)}`)
  if (ids.length > maxSnapshots) throw new Error(`snapshots lists ${ids.length} projections; at most ${maxSnapshots} are rendered`)
  return ids
}

/** A snapshot's file name: `<id>.<theme>.png`. */
export function snapshotName(id, theme) {
  return `${id}.${theme}.png`
}

/**
 * The notes and warnings the CLI printed while drawing a snapshot (`projections: note: …` and `projections: warning: …`
 * on stderr), such as that the image draws the content too small to read: `{severity, message}` in the order printed.
 */
export function snapshotNotes(stderr) {
  return String(stderr ?? '')
    .split(/\r?\n/u)
    .flatMap(line => {
      const [, severity, message] = /^projections: (note|warning): (.+)$/u.exec(line) ?? []
      return severity && message ? [{severity, message: truncate(message.trim(), 4096)}] : []
    })
}

/**
 * What to render for each listed projection: its extraction of the projected commit. Projections that weren't
 * collected, failed or weren't produced are skipped with a reason.
 */
export function snapshotPlan(manifest, ids) {
  const renders = []
  const skipped = []
  for (const id of ids) {
    const entry = manifest.projections.find(projection => projection.id === id)
    if (!entry) skipped.push({id, reason: 'it is not defined at the projected commit'})
    else if (entry.status === 'error') skipped.push({id, reason: 'the projection failed'})
    else if (entry.status === 'not-produced') skipped.push({id, reason: 'the projection was not produced'})
    else renders.push({id, path: entry.path})
  }
  return {renders, skipped}
}

/** A directory in the repository for committed snapshots, such as `.github/projections/snapshots`. */
export function repositoryDirectory(text) {
  const value = String(text ?? '')
    .trim()
    .replaceAll(/^\/+|\/+$/gu, '')
  const parts = value.split('/')
  if (!value || value.length > 200 || parts.some(part => !/^[\w.-]+$/u.test(part) || part === '.' || part === '..' || part === '.git')) {
    throw new Error(`snapshots-path must be a relative directory such as .github/projections/snapshots, not ${JSON.stringify(text)}`)
  }
  return value
}

const branchName = /^(?!-|\/|.*(?:\.\.|\/\/|\.lock$|\/$|@\{))[\w./-]{1,100}$/u

/**
 * Where the snapshots of this run are committed, if anywhere: on a push to the
 * default branch with `snapshots-commit`, into `snapshots-path` on that branch;
 * on a pull request from this repository with `snapshots-branch`, under
 * `pull/<number>/` on that branch (created without history when missing).
 */
export function snapshotTarget(subject, event, {commit, path, branch, message}, repository) {
  if (subject.kind === 'push') {
    if (!commit) return {reason: 'snapshots-commit is not true'}
    const defaultBranch = event?.repository?.default_branch
    if (typeof defaultBranch !== 'string' || subject.ref !== `refs/heads/${defaultBranch}`) {
      return {reason: `snapshots are committed only for pushes to the default branch${defaultBranch ? ` (${defaultBranch})` : ''}`}
    }
    return {
      branch: defaultBranch,
      directory: repositoryDirectory(path),
      expected: subject.revision,
      message: message || 'Update Projections snapshots',
    }
  }
  if (!branch) return {reason: 'snapshots-branch is not set'}
  if (!branchName.test(branch)) throw new Error(`snapshots-branch ${JSON.stringify(branch)} is not a valid branch name`)
  const pull = event?.pull_request
  if (branch === pull?.base?.ref || branch === pull?.head?.ref || branch === event?.repository?.default_branch) {
    throw new Error('snapshots-branch must be a dedicated branch, not the pull request base, head or default branch')
  }
  if (pull?.head?.repo?.full_name !== repository) return {reason: 'pull requests from forks get a read-only token'}
  return {branch, directory: `pull/${subject.number}`, orphan: true, message: `Projections snapshots for #${subject.number}`}
}

/** Git's blob ID of some bytes, to tell whether a committed file already has them. */
export function gitBlobSha(bytes) {
  return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex')
}

const attribute = value => String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

/** A light snapshot that switches to its dark one with the viewer's theme. */
function picture(light, dark, alt) {
  return `<picture>${dark ? `<source media="(prefers-color-scheme: dark)" srcset="${attribute(dark)}">` : ''}<img src="${attribute(light)}" alt="${attribute(alt)}" width="420"></picture>`
}

/**
 * The comment's snapshot section: one thumbnail of each projection of the projected commit, where their images were
 * published, else a link to the snapshots artifact.
 */
/**
 * @param {any} index
 * @param {{images?: any, artifactUrl?: string}} [options]
 */
export function snapshotSection(index, {images, artifactUrl} = {}) {
  const files = index?.snapshots ?? []
  const ids = [...new Set(files.map(file => file.id))]
  if (!ids.length) return []
  const url = name => images?.[name]
  const published = files.every(file => url(file.path))
  if (!published) {
    return artifactUrl ? ['', `Snapshots of ${ids.map(id => `\`${id}\``).join(', ')} are in the [snapshots artifact](${artifactUrl}).`] : []
  }
  const lines = ['', '#### Snapshots']
  for (const id of ids) {
    const light = files.find(file => file.id === id && file.theme === 'light')
    const dark = files.find(file => file.id === id && file.theme === 'dark')
    lines.push('', `**\`${id}\`**`, '', light ? picture(url(light.path), dark && url(dark.path), id) : '—')
  }
  return lines
}
