import ts from 'typescript'
import {operation} from './types.js'

type Named = ts.VariableDeclaration | ts.FunctionDeclaration | ts.MethodDeclaration | ts.PropertyDeclaration

function named(node: ts.Node): node is Named {
  return ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isPropertyDeclaration(node)
}

/** A declaration's name, a class member's qualified by its class (`AppLayers.Live`). */
function declarationName(node: Named): string | undefined {
  if (!node.name || !ts.isIdentifier(node.name)) return undefined
  const owner = node.parent
  if ((ts.isMethodDeclaration(node) || ts.isPropertyDeclaration(node)) && ts.isClassLike(owner) && owner.name) {
    return `${owner.name.text}.${node.name.text}`
  }
  return node.name.text
}

/**
 * The name of the declaration `node` is written in, the nearest that has one. Outside any (a handler passed inline to
 * `listen(…)`), the outermost call it is an argument of names it instead.
 */
export function enclosingName(node: ts.Node): string {
  let outermost: string | undefined
  for (let current: ts.Node = node; !ts.isSourceFile(current); current = current.parent) {
    const name = named(current) ? declarationName(current) : undefined
    if (name) return name
    const parent = current.parent
    if (ts.isCallExpression(parent) && parent.arguments.some(argument => argument === current)) {
      if (ts.isIdentifier(parent.expression) || ts.isPropertyAccessExpression(parent.expression)) outermost = parent.expression.getText()
    }
  }
  return outermost ?? 'Layer'
}

/**
 * What a Layer is called: the declaration it initializes (`DatabaseLive`), the name it's written as when that is all
 * there is (`Orders.Default`, an installed package's Layer), or the Layer constructor that made it inline
 * (`Layer.succeed`), never the name of the declaration that only uses it.
 */
export function layerName(checker: ts.TypeChecker, node: ts.Expression): string {
  const parent = node.parent
  if ((ts.isVariableDeclaration(parent) || ts.isPropertyDeclaration(parent)) && parent.initializer === node) {
    return declarationName(parent) ?? enclosingName(parent)
  }
  if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) return node.getText()
  const method = ts.isCallExpression(node) ? operation(checker, node.expression, 'Layer') : undefined
  return method ? `Layer.${method}` : enclosingName(node)
}
