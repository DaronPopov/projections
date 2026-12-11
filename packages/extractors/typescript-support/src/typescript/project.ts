import path from 'node:path'
import type ts from 'typescript'
import {containedPath, sourcePath, type ExtractorContext} from '../shared.js'
import {compareIds} from '../values.js'
import {entryMappings, inputs, native, slash, sourceExtension, strings, type Project} from './model.js'
import {SourceFiles} from './files.js'
import {createHosts, readLibraries} from './hosts.js'
import {apiPackages, declaresApi} from './packages.js'
import {UNIDENTIFIED_API} from './entries.js'
import {exposed, patternMatch} from './patterns.js'
import {buildPrograms} from './programs.js'
import {AddsNothingAlone, foundPackage, readAlone} from './alone.js'
import type {Selection} from './selection.js'

/**
 * The tsconfig files `inputs.tsconfig` or `inputs.tsconfigs` select, or those nearest the entry points (with the
 * entry points each owns), or the root's.
 */
function selectedConfigs(options: ReturnType<typeof inputs>, files: SourceFiles, entryFiles: string[]): Selection {
  if (options.tsconfig !== undefined && options.tsconfigs !== undefined) {
    throw new Error('Use `inputs.tsconfig` or `inputs.tsconfigs`, not both')
  }
  if (options.tsconfig !== undefined) return {configs: strings([options.tsconfig], 'inputs.tsconfig')}
  if (options.tsconfigs !== undefined) {
    const configs = strings(options.tsconfigs, 'inputs.tsconfigs')
    return {configs, owners: selectedOwners(files.root, configs, entryFiles), adopt: true}
  }
  return nearestConfigs(files, entryFiles)
}

/**
 * Of several selected tsconfig files (a package's each), the one each entry point belongs to: the nearest above it,
 * as its package's, even where its `include` leaves the entry point out. One none is above goes to the first.
 */
function selectedOwners(root: string, configs: string[], entryFiles: string[]): Map<string, string> | undefined {
  if (configs.length < 2) return undefined
  const owners = new Map<string, string>()
  const selected = configs.map(config => {
    const resolved = path.resolve(root, config)
    return {config: resolved, directory: path.dirname(resolved) + path.sep}
  })
  for (const file of entryFiles) {
    const entry = path.resolve(root, file)
    let nearest: (typeof selected)[number] | undefined
    for (const item of selected) {
      if (entry.startsWith(item.directory) && item.directory.length > (nearest?.directory.length ?? -1)) nearest = item
    }
    if (nearest) owners.set(entry, nearest.config)
  }
  return owners
}

/**
 * Without a selected tsconfig, the one an editor would use for each entry point: the nearest `tsconfig.json` above it,
 * so its `paths` and `baseUrl` apply, and only it; an entry point without one gets the default options. Without entry
 * points, the root's, if any.
 */
function nearestConfigs(files: SourceFiles, entryFiles: string[]): Selection {
  if (!entryFiles.length) return {configs: files.texts.has(path.join(files.root, 'tsconfig.json')) ? ['tsconfig.json'] : []}
  const owners = new Map<string, string>()
  for (const file of entryFiles) {
    for (let directory = path.dirname(path.resolve(files.root, file)); files.within(directory); directory = path.dirname(directory)) {
      if (files.texts.has(path.join(directory, 'tsconfig.json'))) {
        owners.set(path.resolve(files.root, file), path.join(directory, 'tsconfig.json'))
        break
      }
      if (directory === files.root) break
    }
  }
  const configs = [...new Set(owners.values())].map(config => slash(path.relative(files.root, config))).toSorted()
  return {configs, owners}
}

/** The tracked sources a pattern in `inputs.entrypoints` (`src/*.ts`) matches that its package exposes. */
function patternFiles(tracked: readonly string[], pattern: string): string[] {
  // As a path is: `./src/./*.ts` is `src/*.ts`, as the entries it gives are resolved.
  const normalized = slash(path.normalize(pattern))
  return tracked.filter(file => {
    if (!sourceExtension.test(file) || file.split('/').includes('node_modules')) return false
    const star = patternMatch(normalized, file)
    return star !== undefined && exposed(normalized, file)
  })
}

/**
 * The files `inputs.entrypoints` names, as an array (of paths and subpath-to-path objects) or a subpath-to-path object,
 * with each pattern's matches.
 */
function selectedEntryFiles(options: ReturnType<typeof inputs>, tracked: readonly string[]): string[] {
  if (options.entrypoints === undefined) return []
  const entryFiles = [...new Set(entryMappings(options.entrypoints).map(([, file]) => file))]
  return entryFiles.flatMap(file => (file.includes('*') ? patternFiles(tracked, file) : [file]))
}

/** Tracked sources, manifests and tsconfig files: what the compiler starts from. */
async function loadTracked(context: ExtractorContext, files: SourceFiles): Promise<void> {
  for (const file of context.files.toSorted()) {
    if (
      (sourceExtension.test(file) || path.basename(file) === 'package.json' || /^tsconfig.*\.json$/u.test(path.basename(file))) &&
      !file.split('/').includes('node_modules')
    ) {
      await containedPath(context, file)
      await files.load(path.join(files.root, file), true)
    }
  }
}

/** The programs' repository sources, outside `node_modules`, each with its program's checker. */
function programSources(files: SourceFiles, programs: Project['programs']): Project['sources'] {
  const sources: Project['sources'] = []
  const seen = new Set<string>()
  // A file is read with the program it is a root of, such as an entry point's own, whose options are its package's;
  // any other with the first program that reaches it (a bundle another package's entry point imports, say).
  const reached = (program: ts.Program) => program.getSourceFiles().map(source => ({source, program}))
  const roots = programs.flatMap(program =>
    program
      .getRootFileNames()
      .flatMap(name => program.getSourceFile(name) ?? [])
      .map(source => ({source, program})),
  )
  for (const {source, program} of [...roots, ...programs.flatMap(reached)]) {
    const outside = !files.within(source.fileName) || native(source.fileName).includes(`${path.sep}node_modules${path.sep}`)
    if (seen.has(source.fileName) || outside) continue
    seen.add(source.fileName)
    if (sourceExtension.test(source.fileName)) sources.push({source, checker: program.getTypeChecker()})
  }
  if (!sources.length) {
    throw new Error('No TypeScript/JavaScript sources found; provide tracked source files and `inputs.tsconfig` or `inputs.entrypoints`')
  }
  return sources.toSorted((a, b) => compareIds(a.source.fileName, b.source.fileName))
}

/**
 * The project a request reads. For the public API (`api`), a request that can't identify one fails before any program
 * is built: no manifest declares it and `inputs.entrypoints` names none (`declaresApi`). Read alone (`--only`), one
 * tsconfig that holds none of it adds nothing instead, as building its programs finds.
 */
export async function projectFor(requested: ExtractorContext, {api = false}: {api?: boolean} = {}): Promise<Project> {
  const root = await sourcePath(requested, '.')
  const files = new SourceFiles(requested, root)
  await loadTracked(requested, files)
  // Read alone (`--only`), the request names only that tsconfig's entry points, and only its programs are built.
  const requestedOptions = inputs(requested)
  const context =
    requested.only === undefined
      ? requested
      : readAlone(requested, files, requested.only, {
          selection: selectedConfigs(requestedOptions, files, selectedEntryFiles(requestedOptions, requested.files)),
          sources: item => selectedEntryFiles({entrypoints: [item]}, requested.files),
        })
  const options = inputs(context)
  const entryFiles = selectedEntryFiles(options, context.files)
  const {configs, owners, adopt} = selectedConfigs(options, files, entryFiles)
  for (const file of [...configs, ...entryFiles]) {
    await containedPath(context, file)
    await files.load(path.join(root, file), true)
  }
  if (api && requested.only === undefined && options.entrypoints === undefined && !declaresApi(files)) {
    throw new Error(UNIDENTIFIED_API)
  }
  const libraries = await readLibraries()
  const hosts = createHosts(files, libraries)
  const {programs, errors, roots, ownRoots} = await buildPrograms(files, hosts, configs, entryFiles, owners, adopt, requested.only)
  // The group's packages, chosen from all its roots, of those the programs built own.
  const packages = apiPackages(files, ownRoots, entryFiles, configs, roots)
  // Without entry points, the API packages found, not the stand-in for the repository root `apiPackages` adds when none
  // is its root; with them, the stand-in may hold their API.
  if (requested.only !== undefined && !entryFiles.length && !packages.some(foundPackage)) throw new AddsNothingAlone()
  return {
    context,
    root,
    texts: files.texts,
    packages,
    programs,
    errors,
    sources: programSources(files, programs),
    libraries: native(libraries.directory),
  }
}
