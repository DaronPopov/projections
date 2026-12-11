import path from 'node:path'
import type ts from 'typescript'
import type {Entity, Extraction, Relationship} from '../types.js'
import {extraction} from '../shared.js'
import {code, evidence, id, inputs, native, slash, sort, type Project} from './model.js'
import {renderer} from './contracts.js'
import {describeExport, typesOnlyNamespace} from './declaration.js'
import {apiEntries, type Entry} from './entries.js'
import {entryModule, entrySource} from './modules.js'
import {MemberNodes} from './members.js'
import {analysisFailure, toleratedErrors, toleratedWarning} from './programs.js'
import {ExtractorFailure, type Diagnostic, type Warned} from '../report.js'
import {resolve} from './symbols.js'
import type {Unresolved} from './unresolved.js'
import {untypedModules} from './untyped.js'

/**
 * Every symbol an entry point exports, resolved through aliases: these are spelled by name in signatures. So are the
 * exported members of an exported namespace of types, by the namespace's name (`API.Left`), which `qualified` gives.
 */
function exportedSymbols(project: Project, entries: Entry[]): {exported: Set<ts.Symbol>; qualified: Map<ts.Symbol, string>} {
  const exported = new Set<ts.Symbol>()
  const qualified = new Map<ts.Symbol, string>()
  const namespaces: [ts.TypeChecker, ts.Symbol, string][] = []
  for (const entry of entries) {
    const {checker} = entrySource(project, entry)
    const module = entryModule(project, entry)
    for (const symbol of checker.getExportsOfModule(module)) {
      const resolved = resolve(checker, symbol)
      if (!resolved) continue
      exported.add(resolved)
      if (typesOnlyNamespace(resolved)) namespaces.push([checker, resolved, symbol.name])
    }
  }
  // After the entry points' own exports, which keep their own names. A namespace exported under several names is
  // named by the first in name order, and so are its members, whatever order the entry points export them in.
  const byName = <T>(items: T[], name: (item: T) => string): T[] =>
    items.toSorted((a, b) => (name(a) < name(b) ? -1 : name(a) > name(b) ? 1 : 0))
  namespaces.splice(0, namespaces.length, ...byName(namespaces, ([, , name]) => name))
  for (let next = namespaces.shift(); next; next = namespaces.shift()) {
    const [checker, namespace, name] = next
    for (const member of byName(checker.getExportsOfModule(namespace), item => item.name)) {
      const resolved = resolve(checker, member)
      if (!resolved || exported.has(resolved)) continue
      exported.add(resolved)
      qualified.set(resolved, `${name}.${member.name}`)
      if (typesOnlyNamespace(resolved)) namespaces.push([checker, resolved, `${name}.${member.name}`])
    }
  }
  return {exported, qualified}
}

/**
 * The package each source file belongs to: the directory of the nearest package manifest above it, or the
 * repository root. A type another package declares is that package's API, so it is spelled by name.
 */
function packages(project: Project): (file: string) => string {
  const owners = new Map<string, string>()
  const owner = (directory: string): string => {
    const known = owners.get(directory)
    if (known !== undefined) return known
    const parent = path.dirname(directory)
    const found =
      project.texts.has(path.join(directory, 'package.json')) || directory === project.root || parent === directory
        ? directory
        : owner(parent)
    owners.set(directory, found)
    return found
  }
  return file => owner(path.dirname(native(file)))
}

/**
 * The public API, judged against the programs' errors: one in a file that declares the API, a type it names or an
 * entry point, a configuration or global error, or an unresolved type in it, fails the extraction, since its types may
 * be wrong; any other error is recorded as a limitation, as it doesn't reach them.
 */
export function publicApi(project: Project): Warned<Extraction> {
  // Entry points limit the program to what they import; without them, the advice is to set them.
  const scoped = inputs(project.context).entrypoints !== undefined
  let built: ReturnType<typeof collect>
  try {
    built = collect(project)
  } catch (error) {
    // What the compiler reported explains most failures to find the API: reported as the analysis failure it is, with
    // why the API couldn't be found ahead of its explanation.
    if (!project.errors.length || !(error instanceof Error)) throw error
    const failure = analysisFailure(project, project.errors, scoped)
    throw new ExtractorFailure(failure.summary, failure.first, `${error.message}\n${failure.message}`, {cause: error})
  }
  const {entities, relationships, unresolved, entries, named} = built
  const relative = (file: string): string => slash(path.relative(project.root, native(file)))
  const declaring = new Set([
    ...entries.map(entry => relative(entry.file)),
    ...entities.flatMap(entity => (entity.evidence ?? []).map(item => item.source)),
    ...[...named].map(relative),
  ])
  // A configuration, options or global error can change every type, so it is the API's too.
  const inApi = (diagnostic: ts.Diagnostic): boolean =>
    diagnostic.file === undefined || diagnostic.file.fileName.endsWith('.json') || declaring.has(relative(diagnostic.file.fileName))
  const fatal = project.errors.filter(inApi)
  if (unresolved.length || fatal.length) {
    throw analysisFailure(project, [...fatal, ...project.errors.filter(error => !inApi(error))], scoped, unresolved, fatal)
  }
  const limitations = [
    'Format conditions (`import`, `require`) are combined; conflicting surfaces require explicit subpath entrypoints. Other conditions reaching different sources are their own entries.',
    'Declaration merging and structural types use checker-visible public shape.',
  ]
  if (entries.some(entry => entry.wildcard)) {
    limitations.push(
      'A wildcard subpath (`./*`) reaches every module it matches, except tests and tooling directories under its pattern, but each declaration is reported once: under a subpath of its own when one exports it, else under the wildcard subpath of the module declaring it, else under the first that re-exports it.',
    )
  }
  const warnings: Diagnostic[] = []
  if (project.errors.length) {
    const limitation = toleratedErrors(project.root, project.errors)
    process.stderr.write(`Warning: ${limitation}\n`)
    limitations.push(limitation)
    warnings.push(toleratedWarning(project.root, project.errors))
  }
  const result = extraction('api/v0', entities, relationships, {
    ecosystem: 'typescript',
    analysis: 'TypeScript checker public exports; implementation bodies and private members excluded',
    limitations,
  })
  return warnings.length ? {...result, warnings} : result
}

/**
 * Which entry reports each declaration a wildcard subpath (`./*`) reaches. A package exposing every module reaches a
 * declaration through each module that re-exports it, but it is the package's API once: under a subpath of its own
 * when one exports it, else under the wildcard subpath of the module declaring it, else under the first that
 * re-exports it. Declarations are compared within a package.
 */
function wildcardReporters(project: Project, entries: Entry[]): (entry: Entry, name: string, declaration: ts.Declaration) => boolean {
  const key = (entry: Entry, declaration: ts.Declaration): string =>
    `${entry.pkg.name}\0${declaration.getSourceFile().fileName}\0${declaration.pos}`
  const fixed = new Set<string>()
  const reporters = new Map<string, {entry: Entry; name: string}>()
  for (const entry of entries) {
    const {checker} = entrySource(project, entry)
    for (const alias of checker.getExportsOfModule(entryModule(project, entry))) {
      const symbol = resolve(checker, alias)
      const declaration = symbol?.valueDeclaration ?? symbol?.declarations?.[0]
      if (!declaration) continue
      const found = key(entry, declaration)
      if (!entry.wildcard) {
        fixed.add(found)
        continue
      }
      const declaring = (candidate: Entry): boolean => native(declaration.getSourceFile().fileName) === candidate.file
      const current = reporters.get(found)
      if (!current || (declaring(entry) && !declaring(current.entry))) reporters.set(found, {entry, name: alias.name})
    }
  }
  return (entry, name, declaration) => {
    if (!entry.wildcard) return true
    const found = key(entry, declaration)
    const reporter = reporters.get(found)
    return !fixed.has(found) && reporter?.entry === entry && reporter.name === name
  }
}

function collect(project: Project): {
  entities: Entity[]
  relationships: Relationship[]
  unresolved: Unresolved[]
  entries: Entry[]
  named: Set<string>
} {
  const entries = apiEntries(project)
  const nodes = new Map<string, Entity>()
  const edges: Relationship[] = []
  const surfaces = new Map<string, string>()
  const {exported, qualified} = exportedSymbols(project, entries)
  const reports = wildcardReporters(project, entries)
  const packageOf = packages(project)
  const unresolved = new Map<string, Unresolved>()
  const named = new Set<string>()
  for (const entry of entries) {
    const {checker} = entrySource(project, entry)
    const home = packageOf(entry.file)
    const program = project.programs.find(candidate => candidate.getTypeChecker() === checker)
    const render = renderer(checker, exported, file => packageOf(file) === home, qualified, program && untypedModules(program))
    const members = new MemberNodes(project, checker, render, nodes, edges)
    for (const alias of checker.getExportsOfModule(entryModule(project, entry))) {
      const symbol = resolve(checker, alias)
      if (symbol?.declarations === undefined || symbol.declarations.length === 0) {
        throw new Error(`Cannot resolve public export ${code(`${entry.pkg.name}:${alias.name}`)}; fix module diagnostics`)
      }
      const declaration = symbol.valueDeclaration ?? symbol.declarations[0]!
      const exportId = id('ts-api', entry.pkg.name, entry.subpath, alias.name)
      // An unresolved type met while rendering an export is looked for in its declaration.
      const described = render.within(declaration, () => describeExport(checker, render, symbol, alias.name, declaration))
      // Every surface a subpath reaches is compared, including one another subpath reports, so a wildcard subpath's
      // conflicting conditions still fail.
      const surface = surfaces.get(exportId)
      if (surface !== undefined && surface !== described.surface) {
        throw new Error(
          `Conflicting public exports for ${code(`${entry.pkg.name}:${entry.subpath}:${alias.name}`)}; give entrypoints distinct subpath keys`,
        )
      }
      surfaces.set(exportId, described.surface)
      if (nodes.has(exportId) || !reports(entry, alias.name, declaration)) continue
      const current: Entity = {
        id: exportId,
        kind: described.isType ? 'type' : 'export',
        label: alias.name,
        data: {signature: described.signature, package: entry.pkg.name, subpath: entry.subpath, contract: described.contract},
        evidence: evidence(project, declaration),
        confidence: 'authoritative',
      }
      nodes.set(exportId, current)
      if (described.structured) render.within(declaration, () => members.add(exportId, symbol, declaration, described.declared))
    }
    for (const item of render.unresolved()) unresolved.set(`${item.file}:${item.line}:${item.name}`, item)
    for (const file of render.named()) named.add(file)
  }
  return {entities: sort([...nodes.values()]), relationships: sort(edges), unresolved: [...unresolved.values()], entries, named}
}
