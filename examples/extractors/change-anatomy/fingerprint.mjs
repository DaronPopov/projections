// Change anatomy's fingerprints: a declaration's syntax serialized without formatting or comments, its bound names
// numbered by position, then hashed. See README.md.
import {createHash} from 'node:crypto'

/** Hex digits kept of a fingerprint's SHA-256: 64 bits, plenty to tell a project's declarations apart. */
const FINGERPRINT_LENGTH = 16

/** What a free identifier (a reference to something declared elsewhere) becomes in the loose fingerprint. */
const FREE = '#'

/** What a property or member name becomes in the loose fingerprint. */
const MEMBER = '.'

/** What a declaration's own name becomes inside it, so recursion survives a rename. */
const SELF = '$self'

export const digest = text => createHash('sha256').update(text).digest('hex').slice(0, FINGERPRINT_LENGTH)

/** Declarations whose `name` is a member's name: properties, methods, accessors, enum members and JSX attributes. */
const namedKinds = ts =>
  new Set([
    ts.SyntaxKind.JsxAttribute,
    ts.SyntaxKind.PropertyAssignment,
    ts.SyntaxKind.PropertyDeclaration,
    ts.SyntaxKind.PropertySignature,
    ts.SyntaxKind.MethodDeclaration,
    ts.SyntaxKind.MethodSignature,
    ts.SyntaxKind.GetAccessor,
    ts.SyntaxKind.SetAccessor,
    ts.SyntaxKind.EnumMember,
  ])

/**
 * Whether an identifier names a member rather than referring to a binding: the name after a `.`, a property, method
 * or accessor's name, an object literal key, a destructured property, a JSX attribute or a qualified type name's right
 * side. Renaming a local never renames these.
 */
function isMemberName(ts, node) {
  const parent = node.parent
  if (!parent) return false
  if (ts.isPropertyAccessExpression(parent)) return parent.name === node
  if (ts.isQualifiedName(parent)) return parent.right === node
  if (ts.isBindingElement(parent)) return parent.propertyName === node
  return namedKinds(ts).has(parent.kind) && parent.name === node
}

/** What a node means beyond its children: an operator, or whether a declaration list is `let` or `const`. */
function extras(ts, node) {
  if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node) || ts.isTypeOperatorNode(node)) return `:${node.operator}`
  if (ts.isVariableDeclarationList(node)) return `:${node.flags & (ts.NodeFlags.Let | ts.NodeFlags.Const | (ts.NodeFlags.Using ?? 0))}`
  if (ts.isMetaProperty(node)) return `:${node.keywordToken}`
  if (ts.isHeritageClause(node)) return `:${node.token}`
  return ''
}

/** The kinds of literal whose text is kept as written: changing a string or a number is a real change. */
const literalKinds = ts =>
  new Set([
    ts.SyntaxKind.StringLiteral,
    ts.SyntaxKind.NumericLiteral,
    ts.SyntaxKind.BigIntLiteral,
    ts.SyntaxKind.NoSubstitutionTemplateLiteral,
    ts.SyntaxKind.RegularExpressionLiteral,
    ts.SyntaxKind.TemplateHead,
    ts.SyntaxKind.TemplateMiddle,
    ts.SyntaxKind.TemplateTail,
  ])

/** A literal's text, or null for any other node; JSX text is trimmed, as whitespace around it doesn't render. */
function literalText(ts, node, literals) {
  if (literals.has(node.kind)) return JSON.stringify(node.text)
  return ts.isJsxText(node) ? JSON.stringify(node.text.trim()) : null
}

/**
 * Serializes nodes into a token stream, without formatting or comments, with bound names replaced by their position.
 * `mode` is `strict` (free identifiers and member names keep their text), `loose` (they become placeholders, recorded
 * in `names` in order) or `shape` (strict, with parameter names left out). `self`, the declaration's own name, becomes
 * a placeholder in every mode.
 */
export function serialize(ts, nodes, {scope, mode, self, names = []}) {
  const out = []
  const literals = literalKinds(ts)
  const identifier = node => {
    const text = node.text
    if (isMemberName(ts, node) || ts.isPrivateIdentifier(node)) {
      if (mode !== 'loose') return `.${text}`
      names.push(text)
      return MEMBER
    }
    if (self !== undefined && text === self) return SELF
    if (scope.has(text)) return `$${scope.get(text)}`
    if (mode !== 'loose') return text
    names.push(text)
    return FREE
  }
  const visit = node => {
    if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) {
      out.push(identifier(node))
      return
    }
    if (mode === 'shape' && ts.isParameter(node)) {
      out.push(`(${node.kind}`, node.dotDotDotToken ? '...' : '', node.questionToken || node.initializer ? '?' : '')
      if (node.type) visit(node.type)
      out.push(')')
      return
    }
    // A shorthand property `{name}` is a key and a reference at once: renaming the local renames the key with it.
    if (ts.isShorthandPropertyAssignment(node)) {
      const key = node.name.text
      if (mode === 'loose') names.push(key)
      out.push(`(${node.kind}`, mode === 'loose' ? MEMBER : `.${key}`, identifier(node.name), ')')
      return
    }
    const literal = literalText(ts, node, literals)
    out.push(`(${node.kind}${extras(ts, node)}`)
    if (literal !== null) out.push(literal)
    ts.forEachChild(node, visit, list => {
      for (const child of list) visit(child)
    })
    out.push(')')
  }
  for (const node of nodes) if (node) visit(node)
  return out.join(' ')
}

/** Syntax nodes counted, so trivially small bodies (`{}`, `return x`) can be kept out of fuzzy matching. */
export function sizeOf(ts, node) {
  let size = 0
  const visit = child => {
    size += 1
    ts.forEachChild(child, visit)
  }
  if (node) visit(node)
  return size
}
