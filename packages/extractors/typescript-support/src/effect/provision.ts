import ts from 'typescript'
import {layerTypes, operation, unresolvedValue} from './types.js'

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
}

/** Explicit provision with Effect.provide, including data-last provide inside pipe. */
export function provision(checker: ts.TypeChecker, call: ts.CallExpression): ProvisionSite[] {
  const sites: ProvisionSite[] = []
  const add = (site: ts.CallExpression, args: readonly ts.Expression[]) => {
    const unresolved: ts.Expression[] = []
    const layers = argumentsAsLayers(checker, args, unresolved)
    if (layers.length || unresolved.length) sites.push({site, layers, unresolved})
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
