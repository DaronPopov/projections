// The blocks V8 would record for a module loaded and none of it run: how `tools test --coverage` counts a source file no
// test loaded, so that its totals match what loading it would give.
import ts from 'typescript'
import type {Profiler} from 'node:inspector'

/** The name V8 infers for a function bound to `node`: a variable's, a property's, an assignment's target or `default`. */
function bindingName(node: ts.Node): string {
  let child = node
  let parent = node.parent
  // Through parentheses and either arm of a conditional, as V8's name inference goes.
  while (ts.isParenthesizedExpression(parent) || (ts.isConditionalExpression(parent) && parent.condition !== child)) {
    child = parent
    parent = parent.parent
  }
  if (ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent) || ts.isPropertyDeclaration(parent)) {
    return ts.isIdentifier(parent.name) || ts.isStringLiteral(parent.name) || ts.isNumericLiteral(parent.name) ? parent.name.text : ''
  }
  if (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken && parent.right === child) {
    return parent.left.getText()
  }
  if (ts.isExportAssignment(parent)) return 'default'
  // A computed method takes the name of the object it is in.
  if (ts.isObjectLiteralExpression(parent)) return bindingName(parent)
  return ''
}

/**
 * A function's name as V8 reports it; '' for a callback, which v8-to-istanbul leaves out of the function totals whether
 * its module ran or not, so counting a file no test loaded keeps the same functions as loading it would.
 */
function functionName(node: ts.SignatureDeclaration): string {
  const name = node.name
  if (name && (ts.isIdentifier(name) || ts.isPrivateIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name))) {
    if (ts.isGetAccessorDeclaration(node)) return `get ${name.text}`
    if (ts.isSetAccessorDeclaration(node)) return `set ${name.text}`
    return name.text
  }
  if (ts.isConstructorDeclaration(node)) return ts.isClassLike(node.parent) && node.parent.name ? node.parent.name.text : ''
  if (ts.isFunctionDeclaration(node)) return 'default'
  if (name) return bindingName(node.parent)
  return bindingName(node)
}

const isStatic = (member: ts.ClassElement) =>
  ts.isClassStaticBlockDeclaration(member) ||
  (ts.canHaveModifiers(member) && (ts.getModifiers(member) ?? []).some(modifier => modifier.kind === ts.SyntaxKind.StaticKeyword))

/**
 * The functions V8 synthesizes for a class's fields: one initializing the instance fields, run by each construction,
 * and one for the static fields and blocks, run as the class is defined. Each spans the members it runs.
 */
function initializers(node: ts.ClassLikeDeclaration, file: ts.SourceFile): {name: string; start: number; end: number}[] {
  const fields = node.members.filter(member => ts.isPropertyDeclaration(member) || ts.isClassStaticBlockDeclaration(member))
  return [
    {name: '<instance_members_initializer>', members: fields.filter(member => !isStatic(member))},
    {name: '<static_initializer>', members: fields.filter(isStatic)},
  ].flatMap(({name, members}) => {
    const [first] = members
    const last = members.at(-1)
    return first && last ? [{name, start: first.getStart(file), end: last.end}] : []
  })
}

/**
 * What V8 records for a module that is loaded and none of its functions called, with nothing counted: the module and its
 * classes' field initializers as blocks, and each function the module's own code defines as an uncalled function, which
 * V8 records without blocks. Functions inside those aren't compiled until their outer function runs, so V8 records none.
 * Counting a file no test loaded this way gives it the totals loading it would.
 */
export function unexecuted(code: string): Profiler.FunctionCoverage[] {
  const file = ts.createSourceFile('module.js', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  const block = (name: string, startOffset: number, endOffset: number, isBlockCoverage = true): Profiler.FunctionCoverage => ({
    functionName: name,
    isBlockCoverage,
    ranges: [{startOffset, endOffset, count: 0}],
  })
  // The module's own block spans its statements: a comment opening the compiled code, or its end, maps to no source line.
  const [first] = file.statements
  const last = file.statements.at(-1)
  const blocks = first && last ? [block('', first.getStart(file), last.end)] : []
  const visit = (node: ts.Node) => {
    if (ts.isClassLike(node)) {
      for (const {name, start, end} of initializers(node, file)) blocks.push(block(name, start, end))
    }
    if (ts.isFunctionLike(node) && 'body' in node && node.body) {
      blocks.push(block(functionName(node), node.getStart(file), node.end, false))
      return
    }
    // An instance field's value is code of the instance initializer, compiled only when an instance is made.
    if (ts.isPropertyDeclaration(node) && !isStatic(node)) return
    ts.forEachChild(node, visit)
  }
  visit(file)
  return blocks
}
