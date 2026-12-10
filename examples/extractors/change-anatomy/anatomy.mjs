// Change anatomy's declarations and their fingerprints, from one source file's syntax tree. Pure: no file system, no
// program and no type checker, so the same text gives the same entities with any TypeScript 5 or 6.
import {createHash} from 'node:crypto'

/** Hex digits kept of a fingerprint's SHA-256: 64 bits, plenty to tell a project's declarations apart. */
const FINGERPRINT_LENGTH = 16

/** What a free identifier (a reference to something declared elsewhere) becomes in the loose fingerprint. */
const FREE = '#'

/** What a property or member name becomes in the loose fingerprint. */
const MEMBER = '.'

/** What a declaration's own name becomes inside it, so recursion survives a rename. */
const SELF = '$self'

const digest = text => createHash('sha256').update(text).digest('hex').slice(0, FINGERPRINT_LENGTH)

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
  const named =
    ts.isJsxAttribute(parent) ||
    ts.isPropertyAssignment(parent) ||
    ts.isPropertyDeclaration(parent) ||
    ts.isPropertySignature(parent) ||
    ts.isMethodDeclaration(parent) ||
    ts.isMethodSignature(parent) ||
    ts.isGetAccessorDeclaration(parent) ||
    ts.isSetAccessorDeclaration(parent) ||
    ts.isEnumMember(parent)
  return named && parent.name === node
}

/** The names a binding pattern or identifier declares, in source order. */
function bindingNames(ts, name, out = []) {
  if (!name) return out
  if (ts.isIdentifier(name)) out.push(name.text)
  else if (ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name)) {
    for (const element of name.elements) if (!ts.isOmittedExpression(element)) bindingNames(ts, element.name, out)
  }
  return out
}

/**
 * Every name bound inside a callable, by first binding position: its type parameters and parameters first, then each
 * local (variables, nested functions and classes, catch bindings, nested parameters and type parameters) in source
 * order. Fingerprints replace these by position, so renaming a parameter or local never changes them. Shadowing is not
 * modeled: an inner binding that reuses an outer name shares its position.
 */
function boundNames(ts, callable) {
  const scope = new Map()
  const bind = name => {
    if (!scope.has(name)) scope.set(name, scope.size)
  }
  for (const parameter of callable.typeParameters ?? []) bind(parameter.name.text)
  for (const parameter of callable.parameters ?? []) for (const name of bindingNames(ts, parameter.name)) bind(name)
  const visit = node => {
    if (ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isBindingElement(node)) {
      for (const name of bindingNames(ts, node.name)) bind(name)
    } else if (
      (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isFunctionExpression(node) || ts.isClassExpression(node)) &&
      node.name
    ) {
      bind(node.name.text)
    } else if (ts.isTypeParameterDeclaration(node)) bind(node.name.text)
    else if (ts.isCatchClause(node) && node.variableDeclaration) {
      for (const name of bindingNames(ts, node.variableDeclaration.name)) bind(name)
    }
    ts.forEachChild(node, visit)
  }
  if (callable.body) visit(callable.body)
  return scope
}

/** What a node means beyond its children: an operator, or whether a declaration list is `let` or `const`. */
function extras(ts, node) {
  if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node) || ts.isTypeOperatorNode(node)) return `:${node.operator}`
  if (ts.isVariableDeclarationList(node)) return `:${node.flags & (ts.NodeFlags.Let | ts.NodeFlags.Const | (ts.NodeFlags.Using ?? 0))}`
  if (ts.isMetaProperty(node)) return `:${node.keywordToken}`
  if (ts.isHeritageClause(node)) return `:${node.token}`
  return ''
}

/** A literal's text, kept as written: changing a string or a number is a real change. */
function literalText(ts, node) {
  if (
    ts.isStringLiteral(node) ||
    ts.isNumericLiteral(node) ||
    ts.isBigIntLiteral(node) ||
    ts.isNoSubstitutionTemplateLiteral(node) ||
    ts.isRegularExpressionLiteral(node) ||
    ts.isTemplateHead(node) ||
    ts.isTemplateMiddle(node) ||
    ts.isTemplateTail(node)
  ) {
    return JSON.stringify(node.text)
  }
  if (ts.isJsxText(node)) return JSON.stringify(node.text.trim())
  return null
}

/**
 * Serializes nodes into a token stream, without formatting or comments, with bound names replaced by their position.
 * `mode` is `strict` (free identifiers and member names keep their text), `loose` (they become placeholders, recorded
 * in `names` in order) or `shape` (strict, with parameter names left out). `self`, the declaration's own name, becomes
 * a placeholder in every mode.
 */
function serialize(ts, nodes, {scope, mode, self, names = []}) {
  const out = []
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
    const literal = literalText(ts, node)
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
function sizeOf(ts, node) {
  let size = 0
  const visit = child => {
    size += 1
    ts.forEachChild(child, visit)
  }
  if (node) visit(node)
  return size
}

let cachedPrinter
const printed = (ts, node, source) => {
  cachedPrinter ??= ts.createPrinter({removeComments: true, omitTrailingSemicolon: true})
  return cachedPrinter.printNode(ts.EmitHint.Unspecified, node, source)
}
const print = (ts, node, source) => printed(ts, node, source).replaceAll(/\s+/gu, ' ')

/** Spaces a line of `text` is indented by per level of braces. */
const INDENT = '  '

/**
 * A declaration's code as people read it in a diff, the same whatever its formatting: printed without comments, its
 * whitespace collapsed, then broken after each `{`, `;` and `}` and indented by depth, so one statement is one line.
 * Line breaks inside string and template literals are collapsed too; the fingerprints, not this text, judge literals.
 */
function codeText(ts, nodes, source) {
  const flat = nodes
    .filter(Boolean)
    .map(node => print(ts, node, source))
    .join('\n')
  const lines = []
  let depth = 0
  for (const piece of flat.split(/(?<=[{};])\s+|\s+(?=\})|\n/u)) {
    const line = piece.trim()
    if (!line) continue
    if (line.startsWith('}')) depth = Math.max(0, depth - 1)
    lines.push(`${INDENT.repeat(depth)}${line}`)
    if (line.endsWith('{')) depth += 1
  }
  return lines.join('\n')
}

/** The decorators and modifiers callers see (`@Get()`, `export`, `static`, `async`, visibility), as written. */
function modifiersOf(ts, node, source) {
  if (!ts.canHaveModifiers(node)) return ''
  const decorators = (ts.canHaveDecorators(node) ? (ts.getDecorators(node) ?? []) : []).map(decorator => print(ts, decorator, source))
  const modifiers = (ts.getModifiers(node) ?? []).map(modifier => ts.tokenToString(modifier.kind))
  return [...decorators, ...modifiers].join(' ')
}

const typeParametersText = (ts, node, source) =>
  node.typeParameters?.length ? `<${node.typeParameters.map(parameter => print(ts, parameter, source)).join(', ')}>` : ''

/**
 * A callable's entity data: the signature people read and the fingerprints the comparator matches on.
 *
 * - `signature`: decorators, modifiers, type parameters, parameters and return type, printed without comments.
 * - `shape`: a fingerprint of the signature without parameter names (types, optionality and modifiers).
 * - `body`: a fingerprint of the body alone, parameters and locals renamed by position, comments and formatting gone,
 *   literals and every other identifier kept.
 * - `loose`: a fingerprint of the signature and body with every free identifier and member name replaced by a
 *   placeholder too: equal when two declarations differ only in what they call things.
 * - `names`: those free identifiers and member names, in the order `loose` replaced them, so a comparator can zip two
 *   lists and read off which name became which.
 * - `locals`: the parameter and local names, in the order fingerprints number them, so a comparator can read off a
 *   renamed parameter or local the same way.
 * - `size`: the body's syntax node count.
 * - `text`: the body as people read it (`codeText`), for showing what a real edit changed.
 */
function callableData(ts, source, {name, modifierNode, functionNode}) {
  const scope = boundNames(ts, functionNode)
  const modifiers = modifiersOf(ts, modifierNode, source)
  const parameters = functionNode.parameters.map(parameter => print(ts, parameter, source)).join(', ')
  const returns = functionNode.type ? `: ${print(ts, functionNode.type, source)}` : ''
  const signatureNodes = [...(functionNode.typeParameters ?? []), ...functionNode.parameters, functionNode.type]
  const names = []
  const loose = serialize(ts, [...signatureNodes, functionNode.body], {scope, mode: 'loose', self: name, names})
  return {
    signature: `${modifiers ? `${modifiers} ` : ''}${typeParametersText(ts, functionNode, source)}(${parameters})${returns}`,
    shape: digest(`${modifiers}|${serialize(ts, signatureNodes, {scope, mode: 'shape', self: name})}`),
    body: digest(serialize(ts, [functionNode.body], {scope, mode: 'strict', self: name})),
    loose: digest(`${modifiers}|${loose}`),
    names,
    locals: [...scope.keys()],
    size: sizeOf(ts, functionNode.body),
    text: codeText(ts, [functionNode.body], source),
  }
}

/** The function an initializer is, through parentheses, `as`, `satisfies` and `!`, or undefined. */
function functionOf(ts, expression) {
  let current = expression
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression?.(current) ||
    ts.isNonNullExpression(current) ||
    ts.isTypeAssertionExpression(current)
  ) {
    current = current.expression
  }
  return ts.isArrowFunction(current) || ts.isFunctionExpression(current) ? current : undefined
}

/** Whether a class member is a callable with a body, and so an entity of its own rather than part of its class. */
function isCallableMember(ts, member) {
  if (ts.isMethodDeclaration(member) || ts.isConstructorDeclaration(member) || ts.isGetAccessorDeclaration(member) || ts.isSetAccessorDeclaration(member)) {
    return Boolean(member.body)
  }
  return ts.isPropertyDeclaration(member) && Boolean(member.initializer && functionOf(ts, member.initializer))
}

/**
 * A class's entity data. Its methods, accessors and constructor are entities of their own, so the class's
 * fingerprints cover only the rest (decorators, modifiers, heritage, type parameters, fields and index signatures):
 * adding or editing a method changes that method, never its class as well.
 */
function classData(ts, node, source, name) {
  const scope = new Map((node.typeParameters ?? []).map((parameter, index) => [parameter.name.text, index]))
  const modifiers = modifiersOf(ts, node, source)
  const heritage = (node.heritageClauses ?? []).map(clause => print(ts, clause, source)).join(' ')
  const header = [...(node.typeParameters ?? []), ...(node.heritageClauses ?? [])]
  const shell = [...header, ...node.members.filter(member => !isCallableMember(ts, member))]
  const names = []
  const loose = serialize(ts, shell, {scope, mode: 'loose', self: name, names})
  return {
    signature: [modifiers, typeParametersText(ts, node, source), heritage].filter(Boolean).join(' '),
    shape: digest(`${modifiers}|${serialize(ts, header, {scope, mode: 'shape', self: name})}`),
    body: digest(serialize(ts, shell, {scope, mode: 'strict', self: name})),
    loose: digest(`${modifiers}|${loose}`),
    names,
    locals: [...scope.keys()],
    size: shell.reduce((total, member) => total + sizeOf(ts, member), 0),
    text: codeText(ts, shell, source),
  }
}

/** A member's name as people write it: `name`, `#name`, `"quoted"` or `[computed]`. */
function memberName(ts, name, source) {
  if (ts.isIdentifier(name) || ts.isPrivateIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) return name.text
  return name.getText(source).replaceAll(/\s+/gu, ' ')
}

/** A member's name, saying which kind of member an accessor or constructor is: `get value`, `set value`, `constructor`. */
function methodName(ts, member, source) {
  if (ts.isConstructorDeclaration(member)) return 'constructor'
  const name = memberName(ts, member.name, source)
  if (ts.isGetAccessorDeclaration(member)) return `get ${name}`
  if (ts.isSetAccessorDeclaration(member)) return `set ${name}`
  return name
}

/**
 * Every declaration change anatomy tracks in one file: functions, classes and function-valued constants at the top
 * level and in namespaces, and each class's methods, accessors, constructor and function-valued fields. Functions
 * nested in other functions are part of their enclosing declaration's body; overload signatures and `declare`d
 * functions have no body and are skipped.
 *
 * Each is `{kind, name, container, qualified, line, column, data}`: `kind` is `function`, `arrow`, `class` or `method`.
 */
export function declarations(ts, source) {
  const found = []
  const add = (kind, name, container, node, data) => {
    const {line, character} = source.getLineAndCharacterOfPosition(node.getStart(source))
    found.push({kind, name, container, qualified: container ? `${container}.${name}` : name, line: line + 1, column: character + 1, data})
  }
  const visitClass = (node, container) => {
    const name = node.name?.text ?? 'default'
    add('class', name, container, node, classData(ts, node, source, name))
    const qualified = container ? `${container}.${name}` : name
    for (const member of node.members) {
      if (!isCallableMember(ts, member)) continue
      const functionNode = ts.isPropertyDeclaration(member) ? functionOf(ts, member.initializer) : member
      add('method', methodName(ts, member, source), qualified, member, callableData(ts, source, {modifierNode: member, functionNode}))
    }
  }
  const visitStatements = (statements, container) => {
    for (const statement of statements) {
      if (ts.isFunctionDeclaration(statement) && statement.body) {
        const name = statement.name?.text ?? 'default'
        add('function', name, container, statement, callableData(ts, source, {name, modifierNode: statement, functionNode: statement}))
      } else if (ts.isClassDeclaration(statement)) {
        visitClass(statement, container)
      } else if (ts.isVariableStatement(statement)) {
        for (const declaration of statement.declarationList.declarations) {
          const functionNode = declaration.initializer && functionOf(ts, declaration.initializer)
          if (!functionNode || !ts.isIdentifier(declaration.name)) continue
          const name = declaration.name.text
          add('arrow', name, container, declaration, callableData(ts, source, {name, modifierNode: statement, functionNode}))
        }
      } else if (ts.isModuleDeclaration(statement) && statement.body) {
        let body = statement.body
        let name = statement.name.text
        while (ts.isModuleDeclaration(body) && body.body) {
          name = `${name}.${body.name.text}`
          body = body.body
        }
        if (ts.isModuleBlock(body)) visitStatements(body.statements, container ? `${container}.${name}` : name)
      }
    }
  }
  visitStatements(source.statements, '')
  return found
}

/** The script kind to parse a file as, from its extension. */
export function scriptKind(ts, file) {
  if (/\.tsx$/u.test(file)) return ts.ScriptKind.TSX
  if (/\.jsx$/u.test(file)) return ts.ScriptKind.JSX
  if (/\.[cm]?js$/u.test(file)) return ts.ScriptKind.JS
  return ts.ScriptKind.TS
}

/** Parses `text` as `file` and returns its declarations (see `declarations`). */
export function declarationsOf(ts, file, text) {
  return declarations(ts, ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(ts, file)))
}
