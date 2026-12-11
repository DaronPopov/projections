import path from 'node:path'
import ts from 'typescript'
import {selectTypeScript} from './compiler.js'
import {requireEffect, unresolvedWarnings, type Unresolved} from './effect/diagnostics.js'
import {layerBindings, type LayerBinding} from './effect/layers.js'
import {provision} from './effect/provision.js'
import {detectReleases} from './effect/release.js'
import {enclosingName} from './effect/names.js'
import {Sites, type Provision} from './effect/sites.js'
import {classKey, declaredTag, layerTypes} from './effect/types.js'
import type {Warned} from './report.js'
import {extraction, type ExtractorContext} from './shared.js'
import {loadTypeScript, startDirectory} from './toolchain.js'
import type {Entity, Extraction, Relationship} from './types.js'
import {child, code, evidence, id, inputs, slash, sort, type Project} from './typescript/model.js'
import {projectFor} from './typescript/project.js'

const vocabulary = 'dependency-injection/v0' as const

interface Root {
  node: ts.Node
  checker: ts.TypeChecker
  bindings: LayerBinding[]
  /** Whether the provision builds its Layers apart from any its program already built (`{local: true}`). */
  local: boolean
}

/** Read the project's Layer types and recognizable composition sites without loading its application. */
export async function collectEffect(context: ExtractorContext): Promise<Warned<Extraction>> {
  const config = inputs(context).tsconfig
  const start = startDirectory(context.toolchain, typeof config === 'string' ? path.dirname(config) : undefined)
  selectTypeScript(loadTypeScript(context.toolchain, start, context.extractor).ts)
  const project = await projectFor(context)
  requireEffect(project)
  detectReleases(project)
  const graph = new EffectGraph(project)
  const sites = new Sites()
  const declarations: {
    node: ts.VariableDeclaration | ts.PropertyDeclaration
    initializer: ts.Expression
    checker: ts.TypeChecker
  }[] = []
  const supplied = new Set<ts.Node>()
  const roots: Root[] = []
  const unresolved: Unresolved[] = []
  for (const {source, checker} of project.sources) {
    if (source.isDeclarationFile) continue
    const visit = (node: ts.Node): void => {
      if (ts.isIdentifier(node)) sites.note(node, checker)
      const tag = declaredTag(checker, node)
      if (tag) graph.declare(checker, tag)
      if ((ts.isVariableDeclaration(node) || ts.isPropertyDeclaration(node)) && node.initializer && layerTypes(checker, node.initializer)) {
        declarations.push({node, initializer: node.initializer, checker})
      }
      if (ts.isCallExpression(node)) {
        for (const {site, layers, unresolved: values, local} of provision(checker, node)) {
          roots.push({
            node: site,
            checker,
            bindings: layerBindings(checker, layers, supplied),
            local,
          })
          for (const value of values) {
            unresolved.push({
              node: value,
              subject: `the value ${code(value.getText())} it provides`,
              types: [],
            })
          }
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  // A named Layer can also be an entry point, even when this project never calls Effect.provide on it.
  const groups = declarations.map(({node, initializer, checker}) => {
    const references = new Set<ts.Node>()
    const bindings = layerBindings(checker, [initializer], references)
    return {node, checker, bindings, references, local: false}
  })
  const referenced = new Set(groups.flatMap(group => [...group.references]))
  for (const group of groups) {
    if (!supplied.has(group.node) && !referenced.has(group.node)) roots.push(group)
  }
  for (const {node, checker, bindings, local} of roots) {
    graph.add(node, bindings, sites.runs(node, checker), local)
    for (const binding of bindings) {
      if (!binding.unresolved.length) continue
      const types = binding.unresolved.map(type => binding.checker.typeToString(type))
      unresolved.push({
        node: binding.node,
        subject: `the Layer ${code(binding.label)}`,
        types,
      })
    }
  }
  const result: Extraction = {
    ...extraction('architecture/v0', sort([...graph.entities.values()]), sort(graph.relationships), {ecosystem: 'effect'}),
    vocabularies: [vocabulary],
  }
  const warnings = unresolvedWarnings(project, unresolved)
  return warnings.length ? {...result, warnings} : result
}

/** Where a provision is written: its module, the declaration it is in, and which of that declaration's provisions. */
type Site = readonly [module: string, name: string, index: string]

/**
 * A registration's lifetime, from where and how its Layer is provided. Effect builds a provision's Layers once per run
 * of the program it provides, sharing each in that build's memo map. So a Layer in a `Layer.fresh` memo map is built
 * apart from the rest of the provision (transient), one provided in a function that runs per call lives for that call
 * (scoped), and one provided once at startup is shared app-wide (singleton). A provision that builds its Layers locally
 * (Effect 4's `Effect.provide(…, {local: true})`) builds them apart from any its program already built, as `Layer.fresh`
 * does (transient). What the Layer acquires with a finalizer (`Layer.scoped`, or a `Layer.effect` whose effect requires
 * `Scope`) is recorded as its `resourceScope`, apart from this.
 */
function lifetimeOf(binding: LayerBinding, runs: Provision, local: boolean) {
  if (binding.boundary) return {lifetime: 'transient', scope: 'Layer.fresh'}
  if (local) return {lifetime: 'transient', scope: 'Effect.provide local'}
  if (runs === 'call') return {lifetime: 'scoped', scope: 'provided per call'}
  if (runs === 'deferred') return {lifetime: 'scoped', scope: 'memoized per run'}
  return {lifetime: 'singleton', scope: 'memoized Layer'}
}

/** A registration's label: where it is provided, numbered when that provision registers the service more than once. */
const registrationLabel = (name: string, ordinal: number): string => (ordinal > 1 ? `${name} #${ordinal}` : name)

class EffectGraph {
  readonly entities = new Map<string, Entity>()
  readonly relationships: Relationship[] = []
  private readonly sites = new Map<string, number>()
  /** The keys of tags declared apart from their service type (`Context.GenericTag`), by that type's symbol. */
  private readonly keys = new Map<ts.Symbol, string>()

  private readonly project: Project

  constructor(project: Project) {
    this.project = project
  }

  private file(node: ts.Node): string {
    return slash(path.relative(this.project.root, node.getSourceFile().fileName))
  }

  /** A tag declared in the project, a service whether or not any Layer provides it. */
  declare(checker: ts.TypeChecker, tag: {service: ts.Type; key: string; node: ts.Node}): void {
    const symbol = tag.service.aliasSymbol ?? tag.service.getSymbol()
    if (symbol && classKey(checker, tag.service) === undefined) this.keys.set(symbol, tag.key)
    this.service(checker, tag.service, tag.node)
  }

  /** A service, keyed by its tag's identifier where that resolves, else by the type and the module declaring it. */
  private service(checker: ts.TypeChecker, type: ts.Type, site: ts.Node): string {
    const symbol = type.aliasSymbol ?? type.getSymbol()
    const declaration = symbol?.declarations?.[0]
    const label = symbol?.getName() ?? checker.typeToString(type)
    const key = classKey(checker, type) ?? (symbol && this.keys.get(symbol))
    const file = declaration ? this.file(declaration) : this.file(site)
    const external = file.startsWith('../') || path.isAbsolute(file) || file.split('/').includes('node_modules')
    const service = key === undefined ? id('service', origin(file), label) : id('service', key)
    if (!this.entities.has(service)) {
      this.entities.set(service, {
        id: service,
        kind: 'service',
        label,
        data: {
          type: label,
          token: key ?? label,
          tokenKind: key === undefined ? 'type' : 'effect-tag',
        },
        evidence: evidence(this.project, external ? site : (declaration ?? site)),
      })
    }
    return service
  }

  add(node: ts.Node, bindings: LayerBinding[], runs: Provision, local: boolean): void {
    const module = this.file(node)
    const name = enclosingName(node)
    const key = `${module}\0${name}`
    const index = (this.sites.get(key) ?? 0) + 1
    this.sites.set(key, index)
    const site: Site = [module, name, String(index)]
    const built = new Set<string>()
    const ordinals = new Map<string, number>()
    const occurrences = new Map<string, number>()
    for (const binding of bindings) {
      // Effect builds a Layer once per memo map, however many times the composition reaches it.
      const memo = `${binding.boundary}\0${binding.identity}`
      if (built.has(memo)) continue
      built.add(memo)
      this.addBinding(node, site, binding, {runs, local}, ordinals, occurrences)
    }
  }

  private addBinding(
    node: ts.Node,
    site: Site,
    binding: LayerBinding,
    {runs, local}: {runs: Provision; local: boolean},
    ordinals: Map<string, number>,
    occurrences: Map<string, number>,
  ): void {
    const {checker, declaration, label, outputs, requirements, resource} = binding
    // Each provision builds its own instance of a Layer, so its implementation is per provision too.
    const written = `${this.file(declaration)}\0${label}`
    const occurrence = (occurrences.get(written) ?? 0) + 1
    occurrences.set(written, occurrence)
    const implementation = id('implementation', this.file(declaration), label, ...site, String(occurrence))
    this.entities.set(implementation, {
      id: implementation,
      kind: 'implementation',
      label,
      data: {factory: label},
      evidence: evidence(this.project, declaration),
    })
    const {lifetime, scope} = lifetimeOf(binding, runs, local)
    const [module, name] = site
    for (const type of outputs) {
      const service = this.service(checker, type, node)
      const ordinal = (ordinals.get(service) ?? 0) + 1
      ordinals.set(service, ordinal)
      // Where it is provided, not what implements it: swapping the implementation keeps the registration.
      const registration = child(service, 'registration', ...site, String(ordinal))
      this.entities.set(registration, {
        id: registration,
        kind: 'registration',
        label: registrationLabel(name, ordinal),
        data: {
          lifetime,
          scope,
          module,
          ordinal,
          registrationKind: 'factory',
          implementation: label,
          ...(resource ? {resourceScope: resource} : {}),
        },
        evidence: evidence(this.project, node),
      })
      this.link('registration', service, registration, `${registration}:binds`)
      this.link('implements', registration, implementation, `${registration}:implements`)
    }
    const dependencies = new Set(requirements.map(type => this.service(checker, type, node)))
    for (const dependency of dependencies) this.link('dependsOn', implementation, dependency, `${implementation}:dependsOn:${dependency}`)
  }

  /** A relationship, its ID composed from IDs already encoded, so nothing in it is encoded twice. */
  private link(kind: string, from: string, to: string, identifier: string): void {
    this.relationships.push({
      id: identifier,
      kind,
      from,
      to,
      confidence: 'derived',
    })
  }
}

/** The module a service type is declared in, an installed package's by its path inside the package. */
function origin(file: string): string {
  const installed = file.split('/node_modules/').at(-1) ?? file
  return installed.startsWith('../') || path.isAbsolute(installed) ? path.basename(installed) : installed
}
