// Change anatomy: every function, method, class and function-valued constant in a TypeScript project, each with
// fingerprints of its signature and body, so a comparator can tell a rename, a move or a signature change from a real
// edit. A custom extractor prototype; see README.md.
import {readdirSync, readFileSync} from 'node:fs'
import path from 'node:path'
import {compareIds, inputs, main} from '../typescript-common/basics.mjs'
import {loadTypeScript} from '../typescript-common/project.mjs'
import {declarationsOf} from './anatomy.mjs'

/** TypeScript sources, without declaration files. */
const TYPESCRIPT = /(?<!\.d)\.[cm]?tsx?$/u

/** JavaScript sources too, with `inputs.javascript`. */
const JAVASCRIPT = /\.[cm]?jsx?$/u

/** Directories never examined: installed packages and build output that happens to be committed. */
const SKIPPED = new Set(['.git', 'node_modules', 'dist', 'build', 'coverage'])

function strings(value, label) {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string' || !item.trim())) {
    throw new Error(`${label} must be an array of nonempty strings`)
  }
  return value.map(item => item.replace(/\/+$/u, ''))
}

/** The repository's source files, sorted, within `include` and outside `exclude` (repository-relative directories). */
function sourceFiles(root, options) {
  const include = strings(options.include, 'inputs.include')
  const exclude = strings(options.exclude, 'inputs.exclude')
  const pattern = file => TYPESCRIPT.test(file) || (options.javascript === true && JAVASCRIPT.test(file))
  const within = (file, directories) => directories.some(directory => file === directory || file.startsWith(`${directory}/`))
  const found = []
  const walk = prefix => {
    const entries = readdirSync(path.join(root, prefix), {withFileTypes: true}).toSorted((a, b) => compareIds(a.name, b.name))
    for (const entry of entries) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        if (!SKIPPED.has(entry.name) && !within(relative, exclude)) walk(relative)
      } else if (entry.isFile() && pattern(relative) && !within(relative, exclude) && (!include.length || within(relative, include))) {
        found.push(relative)
      }
    }
  }
  walk('')
  return found
}

/**
 * The directory above a file's own: `src/helper` for `src/helper/accept/accept.ts`. A file moved or renamed along
 * with its directory keeps its area, which tells it apart from a copy elsewhere (a `deno_dist` mirror, say).
 */
const areaOf = file => file.split('/').slice(0, -2).join('/')

await main(async request => {
  const options = inputs(request) ?? {}
  const ts = loadTypeScript(request)
  // A nested project's declarations are its own, with paths relative to it.
  const root = path.resolve(request.repository.root, request.repository.project ?? '')
  const entities = []
  const ids = new Set()
  for (const file of sourceFiles(root, options)) {
    for (const declaration of declarationsOf(ts, file, readFileSync(path.join(root, file), 'utf8'))) {
      // A name declared twice in one file (in two `if` branches, say) keeps its first ID; later ones are numbered.
      let id = `${file}#${declaration.qualified}`
      for (let occurrence = 2; ids.has(id); occurrence += 1) id = `${file}#${declaration.qualified}~${occurrence}`
      ids.add(id)
      entities.push({
        id,
        kind: declaration.kind,
        label: declaration.qualified,
        data: {file, area: areaOf(file), name: declaration.name, container: declaration.container, ...declaration.data},
        confidence: 'derived',
        evidence: [{kind: 'declaration', source: file, location: {line: declaration.line, column: declaration.column}}],
      })
    }
  }
  return {
    schema: 'architecture/v0',
    entities: entities.toSorted((a, b) => compareIds(a.id, b.id)),
    relationships: [],
    metadata: {
      analysis: 'TypeScript syntax trees, one file at a time; fingerprints of normalized declarations',
      limitations: [
        'Syntax only: no type checking, so a rename is matched by shape, not by resolving references.',
        'Locals are renamed by first binding position; shadowing is not modeled.',
        'Functions nested in other functions, object-literal methods and functions passed to calls are part of their enclosing declaration.',
      ],
    },
  }
})
