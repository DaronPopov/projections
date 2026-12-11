import ts from 'typescript'
import {operation} from './types.js'

export function property(literal: ts.ObjectLiteralExpression, name: string): ts.PropertyAssignment | undefined {
  return literal.properties.find(
    (item): item is ts.PropertyAssignment => ts.isPropertyAssignment(item) && ts.isIdentifier(item.name) && item.name.text === name,
  )
}

/** The options an `Effect.Service` class is declared with: `class X extends Effect.Service<X>()('X', {…})`. */
export function serviceOptions(checker: ts.TypeChecker, declaration: ts.ClassDeclaration): ts.ObjectLiteralExpression | undefined {
  const heritage = declaration.heritageClauses?.find(clause => clause.token === ts.SyntaxKind.ExtendsKeyword)?.types[0]?.expression
  if (!heritage || !ts.isCallExpression(heritage) || !ts.isCallExpression(heritage.expression)) return undefined
  if (operation(checker, heritage.expression.expression, 'Effect') !== 'Service') return undefined
  const options = heritage.arguments[1]
  return options && ts.isObjectLiteralExpression(options) ? options : undefined
}
