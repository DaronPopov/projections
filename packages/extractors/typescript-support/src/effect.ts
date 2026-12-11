import path from 'node:path'
import ts from 'typescript'
import {selectTypeScript} from './compiler.js'
import {layerBindings, provision, type LayerBinding} from './effect/layers.js'
import {layerTypes} from './effect/types.js'
import {extraction, type ExtractorContext} from './shared.js'
import {loadTypeScript, startDirectory} from './toolchain.js'
import type {Entity, Extraction, Relationship} from './types.js'
import {child, evidence, id, inputs, slash, sort, type Project} from './typescript/model.js'
import {projectFor} from './typescript/project.js'

const vocabulary = 'dependency-injection/v0'

/** Read the project's Layer types and recognizable composition sites without loading its application. */
export async function collectEffect(context: ExtractorContext): Promise<Extraction> {
  const config = inputs(context).tsconfig
  const start = startDirectory(context.toolchain, typeof config === 'string' ? path.dirname(config) : undefined)
  selectTypeScript(loadTypeScript(context.toolchain, start, context.extractor).ts)
  const project = await projectFor(context)
  const unresolvedEffect = project.errors.some(error => {
    const message = ts.flattenDiagnosticMessageText(error.messageText, '\n')
    return message.startsWith("Cannot find module 'effect'") || message.startsWith("Cannot find module 'effect/")
  })
  if (unresolvedEffect) throw new Error("effect-di could not resolve Effect's declarations. Install the project's dependencies first.")
  const graph = new EffectGraph(project)
  const declarations: {node: ts.VariableDeclaration; initializer: ts.Expression; checker: ts.TypeChecker}[] = []
  const supplied = new Set<ts.Node>()
  const roots: {node: ts.Node; bindings: LayerBinding[]}[] = []
  for (const {source, checker} of project.sources) {
    if (source.isDeclarationFile) continue
    const visit = (node: ts.Node): void => {
      if (ts.isVariableDeclaration(node) && node.initializer && layerTypes(checker, node.initializer)) {
        declarations.push({node, initializer: node.initializer, checker})
      }
      if (ts.isCallExpression(node)) {
        for (const {site, layers} of provision(checker, node)) {
          roots.push({node: site, bindings: layers.flatMap(layer => layerBindings(checker, layer, supplied))})
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  // A named Layer can also be an entry point, even when this project never calls Effect.provide on it.
  const groups = declarations.map(({node, initializer, checker}) => {
    const references = new Set<ts.Node>()
    const bindings = layerBindings(checker, initializer, references)
    return {node, bindings, references}
  })
  const referenced = new Set(groups.flatMap(group => [...group.references]))
  for (const group of groups) {
    if (!supplied.has(group.node) && !referenced.has(group.node)) roots.push(group)
  }
  for (const {node, bindings} of roots) graph.add(node, bindings)
  return {
    ...extraction('architecture/v0', sort([...graph.entities.values()]), sort(graph.relationships), {ecosystem: 'effect'}),
    vocabularies: [vocabulary],
  }
}

function nameOf(node: ts.Node): string {
  for (let current = node; !ts.isSourceFile(current); current = current.parent) {
    if (ts.isVariableDeclaration(current) || ts.isFunctionDeclaration(current) || ts.isMethodDeclaration(current)) {
      if (current.name && ts.isIdentifier(current.name)) return current.name.text
    }
  }
  return 'Layer'
}

function insideFunction(node: ts.Node): boolean {
  for (let current = node.parent; !ts.isSourceFile(current); current = current.parent) {
    if (ts.isFunctionLike(current)) return true
  }
  return false
}

function lifetimeOf(site: ts.Node, binding: LayerBinding) {
  if (binding.fresh) return {lifetime: 'transient', scope: 'Layer.fresh'}
  if (binding.scoped) return {lifetime: 'scoped', scope: 'Layer.scoped'}
  if (insideFunction(site)) return {lifetime: 'scoped', scope: 'local provision'}
  return {lifetime: 'singleton', scope: 'memoized Layer'}
}

class EffectGraph {
  readonly entities = new Map<string, Entity>()
  readonly relationships: Relationship[] = []
  private readonly sites = new Map<string, number>()

  private readonly project: Project

  constructor(project: Project) {
    this.project = project
  }

  private file(node: ts.Node): string {
    return slash(path.relative(this.project.root, node.getSourceFile().fileName))
  }

  private service(checker: ts.TypeChecker, type: ts.Type, site: ts.Node): string {
    const symbol = type.aliasSymbol ?? type.getSymbol()
    const declaration = symbol?.declarations?.[0]
    const label = symbol?.getName() ?? checker.typeToString(type)
    const file = declaration ? this.file(declaration) : this.file(site)
    const installed = file.split('/node_modules/').at(-1) ?? file
    const external = file.startsWith('../') || path.isAbsolute(file) || file.split('/').includes('node_modules')
    const origin = installed.startsWith('../') || path.isAbsolute(installed) ? path.basename(installed) : installed
    const service = id('service', origin, label)
    if (!this.entities.has(service)) {
      this.entities.set(service, {
        id: service,
        kind: 'service',
        label,
        data: {type: label, token: label, tokenKind: 'effect-tag'},
        evidence: evidence(this.project, external ? site : (declaration ?? site)),
      })
    }
    return service
  }

  add(site: ts.Node, bindings: LayerBinding[]): void {
    const module = this.file(site)
    const siteName = nameOf(site)
    const siteKey = id(module, siteName)
    const siteIndex = (this.sites.get(siteKey) ?? 0) + 1
    this.sites.set(siteKey, siteIndex)
    const shared = new Set<ts.Node>()
    const occurrences = new Map<string, number>()
    for (const binding of bindings) {
      if (!binding.fresh && shared.has(binding.node)) continue
      if (!binding.fresh) shared.add(binding.node)
      this.addBinding(site, binding, siteKey, siteIndex, occurrences)
    }
  }

  private addBinding(site: ts.Node, binding: LayerBinding, siteKey: string, siteIndex: number, occurrences: Map<string, number>): void {
    const {checker, node, outputs, requirements} = binding
    const module = this.file(site)
    const layer = nameOf(node)
    const implementation = id('implementation', this.file(node), layer)
    const edgeKey = child(siteKey, String(siteIndex), implementation)
    const ordinal = (occurrences.get(edgeKey) ?? 0) + 1
    occurrences.set(edgeKey, ordinal)
    // Depending on the provision site a Layer may be built again, even when its definition is shared.
    const factory = child(implementation, siteKey, String(siteIndex), String(ordinal))
    this.entities.set(factory, {
      id: factory,
      kind: 'implementation',
      label: layer,
      data: {factory: layer},
      evidence: evidence(this.project, node),
    })
    const {lifetime, scope} = lifetimeOf(site, binding)
    for (const type of outputs) {
      const service = this.service(checker, type, site)
      const registration = id('registration', factory, service)
      this.entities.set(registration, {
        id: registration,
        kind: 'registration',
        label: layer,
        data: {lifetime, scope, module, ordinal, registrationKind: 'factory', implementation: layer},
        evidence: evidence(this.project, site),
      })
      this.link('registration', service, registration)
      this.link('implements', registration, factory)
    }
    const dependencies = new Set(requirements.map(type => this.service(checker, type, site)))
    for (const dependency of dependencies) this.link('dependsOn', factory, dependency)
  }

  private link(kind: string, from: string, to: string): void {
    this.relationships.push({id: id(kind, from, to), kind, from, to, confidence: 'derived'})
  }
}
