import ts from 'typescript'
import {layerTypes, operation, symbolAt} from './types.js'

export interface LayerBinding {
  node: ts.Expression
  checker: ts.TypeChecker
  outputs: ts.Type[]
  requirements: ts.Type[]
  scoped: boolean
  fresh: boolean
}

const groupOperations = new Set(['merge', 'mergeAll', 'provide', 'provideMerge'])
const scopedOperations = new Set(['scoped', 'scopedDiscard', 'scopedContext'])

function argumentsAsLayers(checker: ts.TypeChecker, args: readonly ts.Expression[]): ts.Expression[] {
  return args.flatMap(arg => {
    if (ts.isArrayLiteralExpression(arg)) return argumentsAsLayers(checker, arg.elements)
    return layerTypes(checker, arg) ? [arg] : []
  })
}

function unwrapped(expression: ts.Expression): ts.Expression {
  if (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression) || ts.isSatisfiesExpression(expression)) {
    return unwrapped(expression.expression)
  }
  return expression
}

/** Explicit provision with Effect.provide, including data-last provide inside pipe. */
export function provision(checker: ts.TypeChecker, call: ts.CallExpression) {
  const sites: {site: ts.CallExpression; layers: ts.Expression[]}[] = []
  const add = (site: ts.CallExpression, args: readonly ts.Expression[]) => {
    const layers = argumentsAsLayers(checker, args)
    if (layers.length) sites.push({site, layers})
  }
  if (operation(checker, call.expression, 'Effect') === 'provide') {
    // The one-argument overload returns a function, which is provision only when actually applied.
    if (call.arguments.length > 1) add(call, call.arguments.slice(1))
  } else if (ts.isCallExpression(call.expression) && operation(checker, call.expression.expression, 'Effect') === 'provide') {
    add(call, call.expression.arguments)
  } else {
    for (const step of pipe(checker, call)?.steps ?? []) {
      if (ts.isCallExpression(step) && operation(checker, step.expression, 'Effect') === 'provide') add(step, step.arguments)
    }
  }
  return sites
}

function pipe(checker: ts.TypeChecker, call: ts.CallExpression) {
  if (operation(checker, call.expression, 'Function') === 'pipe') {
    const [receiver, ...steps] = call.arguments
    return {receiver, steps}
  }
  if (ts.isPropertyAccessExpression(call.expression) && call.expression.name.text === 'pipe') {
    const receiver = call.expression.expression
    if (operation(checker, call.expression, 'Pipeable') === 'pipe' || layerTypes(checker, receiver)) {
      return {receiver, steps: call.arguments}
    }
  }
  return undefined
}

/** Follow local Layer values and known composition forms. Keep leaf requirements before provision subtracts them. */
class LayerReader {
  private readonly active = new Set<ts.Node>()

  private readonly checker: ts.TypeChecker
  private readonly references: Set<ts.Node>

  constructor(checker: ts.TypeChecker, references: Set<ts.Node>) {
    this.checker = checker
    this.references = references
  }

  read(expression: ts.Expression, fresh = false): LayerBinding[] {
    const node = unwrapped(expression)
    if (this.active.has(node)) return []
    this.active.add(node)
    try {
      const declaration = symbolAt(this.checker, node)?.valueDeclaration
      if (declaration && ts.isVariableDeclaration(declaration) && declaration.initializer && layerTypes(this.checker, node)) {
        this.references.add(declaration)
        return this.read(declaration.initializer, fresh)
      }
      return this.readValue(node, fresh)
    } finally {
      this.active.delete(node)
    }
  }

  private readValue(node: ts.Expression, fresh: boolean): LayerBinding[] {
    const types = layerTypes(this.checker, node)
    if (!types) return []
    const boundary = (scoped = false): LayerBinding[] => [{node, checker: this.checker, ...types, scoped, fresh}]
    if (!ts.isCallExpression(node)) return boundary()
    const piped = pipe(this.checker, node)
    if (piped?.receiver && layerTypes(this.checker, piped.receiver)) {
      let bindings = this.read(piped.receiver, fresh)
      for (const step of piped.steps) {
        if (operation(this.checker, step, 'Layer') === 'fresh') {
          bindings = bindings.map(binding => ({...binding, fresh: true}))
        } else if (ts.isCallExpression(step)) {
          const method = operation(this.checker, step.expression, 'Layer')
          if (!method || !groupOperations.has(method)) return boundary()
          const added = this.children(step.arguments, fresh)
          if (!added.length) return boundary()
          bindings.push(...added)
        } else {
          return boundary()
        }
      }
      return bindings.length ? bindings : boundary()
    }
    const applied = ts.isCallExpression(node.expression) ? node.expression : undefined
    const method = operation(this.checker, applied?.expression ?? node.expression, 'Layer')
    const args = applied ? [...node.arguments, ...applied.arguments] : node.arguments
    if (method === 'fresh' || (method && groupOperations.has(method))) {
      const children = this.children(args, fresh || method === 'fresh')
      if (children.length) return children
    }
    // For an opaque factory, only the Layer's typed boundary is known.
    return boundary(method !== undefined && scopedOperations.has(method))
  }

  private children(args: readonly ts.Expression[], fresh: boolean): LayerBinding[] {
    return argumentsAsLayers(this.checker, args).flatMap(arg => this.read(arg, fresh))
  }
}

export function layerBindings(checker: ts.TypeChecker, expression: ts.Expression, references: Set<ts.Node>): LayerBinding[] {
  return new LayerReader(checker, references).read(expression)
}
