import ts from 'typescript'
import {property} from './services.js'
import {effectOperation, layerTypes, operation, unresolvedValue, type EffectOperation} from './types.js'

/** The arguments that are Layers, flattening arrays; each that didn't resolve at all goes to `unresolved`. */
export function argumentsAsLayers(checker: ts.TypeChecker, args: readonly ts.Expression[], unresolved?: ts.Expression[]): ts.Expression[] {
  return args.flatMap(arg => {
    if (ts.isArrayLiteralExpression(arg)) return argumentsAsLayers(checker, arg.elements, unresolved)
    if (layerTypes(checker, arg)) return [arg]
    if (unresolved && unresolvedValue(checker, arg)) unresolved.push(arg)
    return []
  })
}

export function unwrapped(expression: ts.Expression): ts.Expression {
  if (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression) || ts.isSatisfiesExpression(expression)) {
    return unwrapped(expression.expression)
  }
  return expression
}

export interface ProvisionSite {
  site: ts.CallExpression
  layers: ts.Expression[]
  /** What it provides that didn't resolve at all, so whether it is a Layer is unknown. */
  unresolved: ts.Expression[]
  /** Whether it builds its Layers apart from any its program already built (`{local: true}`, Effect 4). */
  local: boolean
}

/** Whether a provision's arguments ask for its Layers to be built locally, where its release reads that option. */
function local(provide: EffectOperation, args: readonly ts.Expression[]): boolean {
  if (!provide.release.localProvide) return false
  return args.some(arg => {
    const option = ts.isObjectLiteralExpression(arg) ? property(arg, 'local') : undefined
    return option?.initializer.kind === ts.SyntaxKind.TrueKeyword
  })
}

/** Explicit provision with Effect.provide, including data-last provide inside pipe. */
export function provision(checker: ts.TypeChecker, call: ts.CallExpression): ProvisionSite[] {
  const sites: ProvisionSite[] = []
  const provideIn = (expression: ts.Expression): EffectOperation | undefined => {
    const found = effectOperation(checker, expression, 'Effect')
    return found?.name === 'provide' ? found : undefined
  }
  const add = (site: ts.CallExpression, provide: EffectOperation, args: readonly ts.Expression[]) => {
    const unresolved: ts.Expression[] = []
    const layers = argumentsAsLayers(checker, args, unresolved)
    if (layers.length || unresolved.length) sites.push({site, layers, unresolved, local: local(provide, args)})
  }
  const direct = provideIn(call.expression)
  const curried = ts.isCallExpression(call.expression) ? provideIn(call.expression.expression) : undefined
  if (direct) {
    // The one-argument overload returns a function, which is provision only when actually applied.
    if (call.arguments.length > 1) add(call, direct, call.arguments.slice(1))
  } else if (curried && ts.isCallExpression(call.expression)) {
    add(call, curried, call.expression.arguments)
  } else {
    for (const step of pipe(checker, call)?.steps ?? []) {
      const provide = ts.isCallExpression(step) ? provideIn(step.expression) : undefined
      if (provide && ts.isCallExpression(step)) add(step, provide, step.arguments)
    }
  }
  return sites
}

export function pipe(checker: ts.TypeChecker, call: ts.CallExpression) {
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
