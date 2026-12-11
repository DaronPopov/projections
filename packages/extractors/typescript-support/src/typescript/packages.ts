import path from 'node:path'
import {record} from '../shared.js'
import {compareIds} from '../values.js'
import {code, slash, type Package} from './model.js'
import {mappings} from './manifest.js'
import type {SourceFiles} from './files.js'

const deepestFirst = (a: Package, b: Package): number => b.directory.length - a.directory.length || compareIds(a.name, b.name)

/** A loaded repository package manifest, not yet parsed. */
interface Manifest {
  file: string
  directory: string
  text: string
}

/**
 * Every loaded repository package manifest, deepest first. Owning a file takes only the manifest's directory, so
 * none is parsed here: an unrelated fixture's manifest that isn't JSON can't fail the extraction of another package.
 */
function manifests(files: SourceFiles): Manifest[] {
  const {root, texts, aliases} = files
  const found: Manifest[] = []
  for (const [file, text] of texts) {
    if (path.basename(file) !== 'package.json' || aliases.has(file) || file.includes(`${path.sep}node_modules${path.sep}`)) continue
    found.push({file, directory: slash(path.relative(root, path.dirname(file))), text})
  }
  return found.toSorted((a, b) => b.directory.length - a.directory.length || compareIds(a.directory, b.directory))
}

/**
 * Whether any loaded repository manifest declares a public API (`exports`, `types` or `typings`). When none does and
 * `inputs.entrypoints` names none, the extraction can't identify one (`apiEntries`), whatever programs it builds, so it
 * fails before building them: the slow part. A manifest that isn't a JSON object counts as declaring one, so its own
 * error is the one reported, as when the programs are built.
 */
export function declaresApi(files: SourceFiles): boolean {
  return manifests(files).some(({text}) => {
    let manifest: unknown
    try {
      manifest = JSON.parse(text)
    } catch {
      return true
    }
    return !manifest || typeof manifest !== 'object' || Array.isArray(manifest) || mappings(manifest as Record<string, unknown>).length > 0
  })
}

/** The package an API package's manifest declares; a manifest that isn't a JSON object fails the extraction. */
function parse(files: SourceFiles, {file, directory, text}: Manifest): Package {
  const relative = slash(path.relative(files.root, file))
  let manifest: Record<string, unknown>
  try {
    manifest = record(JSON.parse(text), relative)
  } catch (error) {
    throw new Error(`Invalid package manifest ${code(relative)}: ${String(error)}`, {cause: error})
  }
  const name = typeof manifest.name === 'string' && manifest.name.trim() ? manifest.name : directory || '(root)'
  return {name, directory, manifest}
}

/**
 * The API packages are those owning the selected program's root files (the
 * tsconfig's files or the entry points), not every manifest in the tree: a
 * monorepo's unrelated packages and fixtures neither contribute exports nor
 * need unique names, and only the API packages' manifests are parsed. Without
 * entry points, a package's own tsconfig selects only that package, even when
 * it includes another's sources. `allRoots`, the roots of programs not built
 * (a group read one tsconfig at a time), take part in that choice.
 *
 * `programRoots` are the built programs' own roots, not the ambient type
 * packages a narrowed program also keeps as roots: an installed
 * `@types/node` adds globals, not API, and would otherwise be owned by the
 * repository root's manifest, which may share a workspace package's name.
 */
export function apiPackages(
  files: SourceFiles,
  programRoots: readonly string[],
  entryFiles: string[],
  configs: string[],
  allRoots?: readonly string[],
): Package[] {
  const candidates = manifests(files)
  const ownerOf = (relative: string): Manifest | undefined =>
    candidates.find(item => !item.directory || relative === item.directory || relative.startsWith(`${item.directory}/`))
  const configured = configs.map(config => ownerOf(slash(path.dirname(path.normalize(config)))))
  const only = !entryFiles.length && configured.length && configured.every(pkg => pkg?.directory) ? new Set(configured) : undefined
  const rootFiles = new Set([...programRoots.map(file => path.resolve(file)), ...entryFiles.map(file => path.resolve(files.root, file))])
  // A solution tsconfig in a package directory (`"files": []`) owns none of the roots: its references are the API.
  // Of a group read one tsconfig at a time, that is decided on all the group's roots (`allRoots`), as read together.
  const owners = [...(allRoots ?? rootFiles)].map(file => ownerOf(slash(path.relative(files.root, file))))
  const selected = only && owners.some(pkg => pkg && only.has(pkg)) ? only : undefined
  const packages: Package[] = []
  const parsed = new Set<Manifest>()
  for (const file of [...rootFiles].toSorted()) {
    const owner = ownerOf(slash(path.relative(files.root, file)))
    if (owner && !parsed.has(owner) && (!selected || selected.has(owner))) {
      parsed.add(owner)
      const pkg = parse(files, owner)
      if (packages.some(other => other.name === pkg.name)) {
        throw new Error(`Duplicate package name ${code(pkg.name)}; package identities must be unique`)
      }
      packages.push(pkg)
    }
  }
  if (!packages.some(pkg => !pkg.directory)) packages.push({name: '(root)', directory: '', manifest: {}})
  return packages.toSorted(deepestFirst)
}
