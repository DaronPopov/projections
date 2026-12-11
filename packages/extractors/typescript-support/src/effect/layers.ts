import ts from 'typescript'
import {layerName} from './names.js'
import {argumentsAsLayers, pipe, unwrapped} from './provision.js'
import {property, serviceOptions} from './services.js'
import {declaredTag, layerTypes, layerTypesOf, operation, symbolAt, type LayerTypes} from './types.js'

export interface LayerBinding extends LayerTypes {
  /** The Layer expression. */
  node: ts.Expression
  /** Where its implementation is written: the expression, or the `Effect.Service` class for its `Default`. */
  declaration: ts.Node
  /** What the implementation is called (`DatabaseLive`, `Orders.Default`). */
  label: string
  checker: ts.TypeChecker
  /**
   * The constructor that ties what the Layer acquires to a scope (`Layer.scoped`), whose finalizer runs when the scope
   * of the Layer's build closes. That is the resource's scope, not how often the Layer is built.
   */
  resource: string | undefined
  /**
   * The memo map Effect builds it in: `''` for the provision's own, and a nested path for each build of a `Layer.fresh`,
   * which builds what it wraps in a memo map of its own every time it is reached.
   */
  boundary: string
  /** What Effect memoizes the Layer by within a memo map: the Layer value itself, here its declaration or expression. */
  identity: string
  /** The key of the tag it is constructed with (`Layer.succeed(Primary, …)`), since tags can share a service type. */
  key?: string
}

/** The Layers a provision builds, and the values composed into them that didn't resolve at all. */
export interface LayerReading {
  bindings: LayerBinding[]
  unresolved: ts.Expression[]
}

const groupOperations = new Set(['merge', 'mergeAll', 'provide', 'provideMerge'])
const scopedOperations = new Set(['scoped', 'scopedDiscard', 'scopedContext'])

/**
 * A declaration whose initializer every reference to it stands for: a variable or a static class property. An instance
 * property's initializer makes a new Layer for each instance, so a reference to it is a value of its own.
 */
export type Initialized = (ts.VariableDeclaration | ts.PropertyDeclaration) & {initializer: ts.Expression}

export function initialized(node: ts.Node | undefined): node is Initialized {
  if (node === undefined || !(ts.isVariableDeclaration(node) || ts.isPropertyDeclaration(node)) || node.initializer === undefined) {
    return false
  }
  return ts.isVariableDeclaration(node) || Boolean(ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Static)
}

/** The Layer constructors that take the tag they provide first (`Layer.succeed(Database, …)`). */
const taggedConstructors = new Set(['succeed', 'sync', 'effect', 'scoped'])

/** Bindings read in `from`, moved into `to` (a fresh memo map), with the memo maps nested in them. */
function rebased(bindings: LayerBinding[], from: string, to: string): LayerBinding[] {
  return bindings.map(binding => ({
    ...binding,
    boundary: `${to}${binding.boundary.slice(from.length)}`,
  }))
}

/** Numbers what Effect memoizes by, so a Layer reached twice reads as one. */
class Identities {
  private readonly numbers = new Map<object, number>()

  of(item: object): string {
    const known = this.numbers.get(item)
    if (known !== undefined) return String(known)
    const next = this.numbers.size
    this.numbers.set(item, next)
    return String(next)
  }
}

/** Follow local Layer values and known composition forms. Keep leaf requirements before provision subtracts them. */
class LayerReader {
  private readonly active = new Set<ts.Node>()
  private readonly identities = new Identities()
  /** What each Layer value read in a memo map holds, by memo map and identity: Effect builds it there once. */
  private readonly built = new Map<string, LayerBinding[]>()
  /** How many fresh builds have been read, to tell each apart. */
  private builds = 0
  /** Values composed into a Layer whose type didn't resolve at all, so whether they are Layers is unknown. */
  readonly unresolved: ts.Expression[] = []

  private readonly checker: ts.TypeChecker
  private readonly references: Set<ts.Node>

  constructor(checker: ts.TypeChecker, references: Set<ts.Node>) {
    this.checker = checker
    this.references = references
  }

  read(expression: ts.Expression, boundary = ''): LayerBinding[] {
    const node = unwrapped(expression)
    if (this.active.has(node)) return []
    this.active.add(node)
    try {
      const declaration = symbolAt(this.checker, node)?.valueDeclaration
      if (initialized(declaration) && layerTypes(this.checker, node)) {
        this.references.add(declaration)
        return this.read(declaration.initializer, boundary)
      }
      return this.readValue(node, boundary)
    } finally {
      this.active.delete(node)
    }
  }

  /**
   * The Layer value an expression evaluates to, as Effect's memo map tells them apart: a property read (`X.Default`)
   * or a name each time the same value, any other expression a value of its own.
   */
  private identity(node: ts.Expression): string {
    if (ts.isPropertyAccessExpression(node)) {
      const owner = symbolAt(this.checker, node.expression)
      if (owner) return `${this.identities.of(owner)}.${node.name.text}`
    }
    const symbol = ts.isIdentifier(node) ? symbolAt(this.checker, node) : undefined
    return this.identities.of(symbol ?? node)
  }

  /** The memo map a fresh Layer opens inside `boundary` each time it is built: Effect never memoizes a fresh Layer. */
  private fresh(boundary: string, identity: string): string {
    this.builds += 1
    return `${boundary}/${identity}#${this.builds}`
  }

  /** Whether the value is a fresh Layer itself (`Layer.fresh(…)`, `….pipe(Layer.fresh)`), not one composed of it. */
  private isFresh(node: ts.Expression): boolean {
    if (!ts.isCallExpression(node)) return false
    const piped = pipe(this.checker, node)
    const last = piped ? piped.steps.at(-1) : node.expression
    return last !== undefined && operation(this.checker, last, 'Layer') === 'fresh'
  }

  /** The key of the tag a Layer constructor is given first, directly or curried (`Layer.succeed(Tag)(value)`). */
  private tagKey(method: string | undefined, call: ts.CallExpression): string | undefined {
    if (!method || !taggedConstructors.has(method)) return undefined
    const [tag] = call.arguments
    const declaration = tag && symbolAt(this.checker, unwrapped(tag))?.valueDeclaration
    return declaration ? declaredTag(this.checker, declaration)?.key : undefined
  }

  private binding(node: ts.Expression, types: LayerTypes, boundary: string, resource?: string, key?: string): LayerBinding {
    const label = layerName(this.checker, node)
    return {
      node,
      declaration: node,
      label,
      checker: this.checker,
      ...types,
      resource,
      boundary,
      identity: this.identity(node),
      ...(key === undefined ? {} : {key}),
    }
  }

  /**
   * The Layers a value holds. Effect memoizes every Layer value it reaches in a memo map, so one read again there is
   * the same build; a fresh Layer is the exception, built again each time it is reached.
   */
  private readValue(node: ts.Expression, boundary: string): LayerBinding[] {
    const types = layerTypes(this.checker, node)
    if (!types) return []
    if (this.isFresh(node)) return this.compose(node, types, boundary)
    const memo = `${boundary}\0${this.identity(node)}`
    const known = this.built.get(memo) ?? this.compose(node, types, boundary)
    this.built.set(memo, known)
    return [...known]
  }

  private compose(node: ts.Expression, types: LayerTypes, boundary: string): LayerBinding[] {
    const service = this.serviceLayer(node, types, boundary)
    if (service) return service
    const leaf = (resource?: string): LayerBinding[] => [this.binding(node, types, boundary, resource)]
    if (!ts.isCallExpression(node)) return leaf()
    const piped = pipe(this.checker, node)
    if (piped?.receiver && layerTypes(this.checker, piped.receiver)) {
      let bindings = this.read(piped.receiver, boundary)
      for (const [index, step] of piped.steps.entries()) {
        if (operation(this.checker, step, 'Layer') === 'fresh') {
          bindings = rebased(bindings, boundary, this.fresh(boundary, `${this.identity(node)}.${index}`))
        } else if (ts.isCallExpression(step)) {
          const method = operation(this.checker, step.expression, 'Layer')
          if (!method || !groupOperations.has(method)) return leaf()
          const added = this.children(step.arguments, boundary)
          if (!added.length) return leaf()
          bindings.push(...added)
        } else {
          return leaf()
        }
      }
      return bindings.length ? bindings : leaf()
    }
    const applied = ts.isCallExpression(node.expression) ? node.expression : undefined
    const method = operation(this.checker, applied?.expression ?? node.expression, 'Layer')
    const args = applied ? [...node.arguments, ...applied.arguments] : node.arguments
    if (method === 'fresh' || (method && groupOperations.has(method))) {
      const children = this.children(args, method === 'fresh' ? this.fresh(boundary, this.identity(node)) : boundary)
      if (children.length) return children
    }
    const resource = method !== undefined && scopedOperations.has(method) ? `Layer.${method}` : undefined
    // For an opaque factory, only the Layer's typed boundary is known.
    return [this.binding(node, types, boundary, resource, this.tagKey(method, applied ?? node))]
  }

  /**
   * An `Effect.Service` class's `Default` (or `Default(…)`): its own Layer, built from the options it is declared with,
   * provided with the `dependencies` they list, as Effect builds it (`Layer.provide(DefaultWithoutDependencies, …)`).
   */
  private serviceLayer(node: ts.Expression, types: LayerTypes, boundary: string): LayerBinding[] | undefined {
    const access = ts.isCallExpression(node) ? node.expression : node
    if (!ts.isPropertyAccessExpression(access) || access.name.text !== 'Default') return undefined
    const owner = symbolAt(this.checker, access.expression)
    const declaration = owner?.valueDeclaration
    const options = declaration && ts.isClassDeclaration(declaration) ? serviceOptions(this.checker, declaration) : undefined
    if (!owner || !declaration || !options) return undefined
    const resource = property(options, 'scoped') ? 'Effect.Service scoped' : undefined
    const listed = property(options, 'dependencies')?.initializer
    const dependencies = listed && ts.isArrayLiteralExpression(listed) ? this.children(listed.elements, boundary) : []
    const own = (dependencies.length ? this.withoutDependencies(access, node) : undefined) ?? types
    const label = `${owner.getName()}.Default`
    return [
      {
        node,
        declaration,
        label,
        checker: this.checker,
        ...own,
        resource,
        boundary,
        identity: this.identity(node),
      },
      ...dependencies,
    ]
  }

  /** The types of the class's `DefaultWithoutDependencies`, applied as `Default` is when it takes arguments. */
  private withoutDependencies(access: ts.PropertyAccessExpression, node: ts.Expression): LayerTypes | undefined {
    const symbol = this.checker.getPropertyOfType(this.checker.getTypeAtLocation(access.expression), 'DefaultWithoutDependencies')
    if (!symbol) return undefined
    const layer = this.checker.getTypeOfSymbolAtLocation(symbol, access)
    const [signature] = node === access ? [] : layer.getCallSignatures()
    return layerTypesOf(this.checker, signature ? signature.getReturnType() : layer)
  }

  private children(args: readonly ts.Expression[], boundary: string): LayerBinding[] {
    return argumentsAsLayers(this.checker, args, this.unresolved).flatMap(arg => this.read(arg, boundary))
  }
}

/** The Layers one provision builds together, in one memo map: what it provides, read through its composition. */
export function layerBindings(checker: ts.TypeChecker, expressions: readonly ts.Expression[], references: Set<ts.Node>): LayerReading {
  const reader = new LayerReader(checker, references)
  const bindings = expressions.flatMap(expression => reader.read(expression))
  return {bindings, unresolved: reader.unresolved}
}
