// The names a declaration binds, numbered by position, which fingerprints use in place of the names themselves.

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
export function boundNames(ts, callable) {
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
