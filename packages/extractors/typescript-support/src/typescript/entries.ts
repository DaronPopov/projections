import path from 'node:path'
import {glob, record} from '../shared.js'
import {code, inputs, native, slash, strings, type Package, type Project} from './model.js'
import {alternatives, codeTarget, isBuildOutput, layouts, patternSources, sourcesOf, type Layout} from './outputs.js'
import {typesVersionTargets} from './versions.js'

function owner(project: Project, file: string): Package {
  const relative = slash(path.relative(project.root, file))
  return project.packages.find(pkg => !pkg.directory || relative.startsWith(`${pkg.directory}/`))!
}

export interface Entry {
  pkg: Package
  subpath: string
  file: string
}
/** Adds a subpath's entry point: the first of `relative` and then `fallbacks` (repository-relative) the program has. */
type Add = (pkg: Package, subpath: string, relative: string, fallbacks?: string[]) => void

/** The conditions' targets, preferring `types` where a condition object names it. */
function targets(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(targets)
  if (typeof value !== 'object' || value === null) return []
  const conditions = value as Record<string, unknown>
  if (conditions.types !== undefined) return targets(conditions.types)
  return Object.values(conditions).flatMap(targets)
}

/** A package's public subpaths and their targets, from `exports`, or `types`/`typings`. */
function mappings(manifest: Record<string, unknown>): [string, unknown][] {
  const exports = manifest.exports
  if (exports !== undefined) {
    return exports && typeof exports === 'object' && !Array.isArray(exports) && Object.keys(exports).some(key => key.startsWith('.'))
      ? Object.entries(exports)
      : [['.', exports]]
  }
  if (manifest.types !== undefined || manifest.typings !== undefined) return [['.', manifest.types ?? manifest.typings]]
  return []
}

/**
 * Every program source a wildcard export target matches, as its own subpath. As in Node's subpath patterns, the
 * subpath has one `*`, and every `*` in the target stands for the same text, which takes the subpath's `*`'s place.
 */
function addWildcard(project: Project, add: Add, pkg: Package, subpath: string, target: string, relative: string, layout: Layout[]): void {
  const [head, tail, ...more] = subpath.split('*')
  if (tail === undefined || more.length) {
    throw new Error(
      `Package export ${code(pkg.name)} ${code(subpath)} maps to wildcard ${code(target)} without exactly one \`*\` of its own; set \`inputs.entrypoints\``,
    )
  }
  const absolute = path.resolve(project.root, relative)
  // A pattern of output (`dist/*.js`) matches the sources it is built from, the first pattern that matches any.
  for (const resolved of [absolute, ...patternSources(layout, absolute)]) {
    const pattern = glob(slash(resolved))
    const pieces = resolved.split('*')
    const fixed = pieces.join('').length
    let matched = false
    for (const {source} of project.sources.filter(item => pattern.test(slash(item.source.fileName)))) {
      const file = native(source.fileName)
      const replacement = file.slice(pieces[0]!.length, pieces[0]!.length + (file.length - fixed) / (pieces.length - 1))
      if (pieces.join(replacement) !== file) continue
      matched = true
      add(pkg, `${head}${slash(replacement)}${tail}`, slash(path.relative(project.root, source.fileName)))
    }
    if (matched) return
  }
  throw new Error(`Package export wildcard ${code(target)} matched no program sources; set \`inputs.entrypoints\``)
}

function addPackage(project: Project, add: Add, pkg: Package, layout: Layout[]): void {
  const exports = pkg.manifest.exports
  for (const [subpath, value] of mappings(pkg.manifest)) {
    if (value === null) continue
    const all = [...new Set(targets(value))].toSorted()
    if (!all.length) throw new Error(`Unsupported package exports for ${code(pkg.name)} ${code(subpath)}; set \`inputs.entrypoints\``)
    // A subpath that exports only data or styles (`./package.json`, `./styles.css`) has no API.
    const paths = all.filter(codeTarget)
    const fallbacks = typesVersionTargets(pkg.manifest, subpath).map(target => slash(path.join(pkg.directory, target)))
    for (const target of paths) {
      if (!target.startsWith('./') && exports !== undefined) {
        throw new Error(`Package export ${code(pkg.name)} ${code(subpath)} must be repository-local; set \`inputs.entrypoints\``)
      }
      const relative = slash(path.join(pkg.directory, target))
      if (target.includes('*')) addWildcard(project, add, pkg, subpath, target, relative, layout)
      else add(pkg, subpath, relative, fallbacks)
    }
  }
}

export function apiEntries(project: Project): Entry[] {
  const explicit = inputs(project.context).entrypoints
  const entries: Entry[] = []
  const layout = layouts(project)
  const inProgram = (candidate: string): boolean => project.sources.some(item => native(item.source.fileName) === candidate)
  const add: Add = (pkg, subpath, relative, fallbacks = []) => {
    const absolute = path.resolve(project.root, relative)
    // An output file that isn't there (an unbuilt `dist/index.d.mts`) is found by the source the tsconfig builds it from.
    const candidates = [
      ...alternatives(absolute),
      ...sourcesOf(layout, absolute),
      ...fallbacks.flatMap(fallback => {
        const resolved = path.resolve(project.root, fallback)
        return [...alternatives(resolved), ...sourcesOf(layout, resolved)]
      }),
    ]
    const file = candidates.find(inProgram)
    if (!file) {
      throw new Error(
        isBuildOutput(layout, path.resolve(project.root, pkg.directory), absolute)
          ? `Public API entrypoint ${code(relative)} for ${code(pkg.name)} (${code(subpath)}) is build output, which isn't in the examined revision unless it is committed, ` +
              `and no tsconfig \`outDir\` and \`rootDir\` or \`typesVersions\` map it back to a source file. ` +
              `Set \`inputs.entrypoints\` to the package's source entry points (for example \`{".": "${slash(path.join(pkg.directory, 'src/index.ts'))}"}\`).`
          : `Public API entrypoint ${code(relative)} for ${code(pkg.name)} (${code(subpath)}) is missing or outside the selected tsconfig program. Set \`inputs.entrypoints\` to source entrypoints or include its declarations.`,
      )
    }
    entries.push({pkg, subpath, file})
  }
  if (explicit !== undefined) {
    const mapping = Array.isArray(explicit)
      ? strings(explicit, 'inputs.entrypoints').map(file => ['.', file] as const)
      : (Object.entries(record(explicit, 'inputs.entrypoints')) as [string, string][])
    for (const [subpath, relative] of mapping) add(owner(project, path.resolve(project.root, relative)), subpath, relative)
    return entries
  }
  for (const pkg of project.packages) addPackage(project, add, pkg, layout)
  if (!entries.length) {
    throw new Error(
      'Cannot identify the public API. Define `package.json` `exports` or `types`, or `inputs.entrypoints` (an array of paths or a subpath-to-path object).',
    )
  }
  return entries
}
