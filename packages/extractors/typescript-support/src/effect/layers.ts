import ts from 'typescript'
import {layerName} from './names.js'
import {argumentsAsLayers, pipe, unwrapped} from './provision.js'
import {property, serviceOptions} from './services.js'
import {
  effectOperation,
  layerTypes,
  layerTypesOf,
  operation,
  requiresScope,
  symbolAt,
  type EffectOperation,
  type LayerTypes,
} from './types.js'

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
   * The memo map Effect builds it in: `''` for the provision's own, and a nested path for each `Layer.fresh`, which
   * builds what it wraps in a memo map of its own.
   */
  boundary: string
  /** What Effect memoizes the Layer by within a memo map: the Layer value itself, here its declaration or expression. */
  identity: string
}

const groupOperations = new Set(['merge', 'mergeAll', 'provide', 'provideMerge'])

/** A declaration whose initializer a reference to it stands for: a variable or a class property. */
type Initialized = (ts.VariableDeclaration | ts.PropertyDeclaration) & {initializer: ts.Expression}

function initialized(node: ts.Node | undefined): node is Initialized {
  return node !== undefined && (ts.isVariableDeclaration(node) || ts.isPropertyDeclaration(node)) && node.initializer !== undefined
}

/** The memo map `Layer.fresh` opens inside `boundary`, one per fresh Layer value. */
const fresh = (boundary: string, identity: string): string => `${boundary}/${identity}`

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

  private binding(node: ts.Expression, types: LayerTypes, boundary: string, resource?: string): LayerBinding {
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
    }
  }

  private readValue(node: ts.Expression, boundary: string): LayerBinding[] {
    const types = layerTypes(this.checker, node)
    if (!types) return []
    const service = this.serviceLayer(node, types, boundary)
    if (service) return service
    const leaf = (resource?: string): LayerBinding[] => [this.binding(node, types, boundary, resource)]
    if (!ts.isCallExpression(node)) return leaf()
    const piped = pipe(this.checker, node)
    if (piped?.receiver && layerTypes(this.checker, piped.receiver)) {
      let bindings = this.read(piped.receiver, boundary)
      for (const [index, step] of piped.steps.entries()) {
        if (operation(this.checker, step, 'Layer') === 'fresh') {
          bindings = rebased(bindings, boundary, fresh(boundary, `${this.identity(node)}.${index}`))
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
    const constructor = effectOperation(this.checker, applied?.expression ?? node.expression, 'Layer')
    const method = constructor?.name
    const args = applied ? [...node.arguments, ...applied.arguments] : node.arguments
    if (method === 'fresh' || (method && groupOperations.has(method))) {
      const children = this.children(args, method === 'fresh' ? fresh(boundary, this.identity(node)) : boundary)
      if (children.length) return children
    }
    // For an opaque factory, only the Layer's typed boundary is known.
    return leaf(constructor && this.resource(constructor, args))
  }

  /**
   * The resource scope a Layer constructor ties what it acquires to: a scoped constructor by its name (`Layer.scoped`,
   * Effect 3), or one that closes its effect's scope (`Layer.effect`, Effect 4) given an effect that requires `Scope`.
   */
  private resource(constructor: EffectOperation, args: readonly ts.Expression[]): string | undefined {
    const {name, release} = constructor
    if (release.scopedConstructors.has(name)) return `Layer.${name}`
    if (release.scopeClosing.has(name) && args.some(arg => requiresScope(this.checker, arg))) return `Layer.${name} scoped`
    return undefined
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
    return argumentsAsLayers(this.checker, args).flatMap(arg => this.read(arg, boundary))
  }
}

/** The Layers one provision builds together, in one memo map: what it provides, read through its composition. */
export function layerBindings(checker: ts.TypeChecker, expressions: readonly ts.Expression[], references: Set<ts.Node>): LayerBinding[] {
  const reader = new LayerReader(checker, references)
  return expressions.flatMap(expression => reader.read(expression))
}
