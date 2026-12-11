import ts from 'typescript'

function effectFile(node: ts.Node, module: string): boolean {
  const name = node.getSourceFile().fileName.replaceAll('\\', '/')
  return name.endsWith(`/node_modules/effect/dist/dts/${module}.d.ts`) || name.endsWith(`/node_modules/effect/src/${module}.ts`)
}

export function symbolAt(checker: ts.TypeChecker, expression: ts.Expression): ts.Symbol | undefined {
  const symbol = checker.getSymbolAtLocation(expression)
  return symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
}

export function operation(checker: ts.TypeChecker, expression: ts.Expression, module: string): string | undefined {
  const symbol = symbolAt(checker, expression)
  return symbol?.declarations?.some(node => effectFile(node, module)) ? symbol.getName() : undefined
}

function members(type: ts.Type | undefined): ts.Type[] {
  if (!type || type.flags & (ts.TypeFlags.Never | ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.TypeParameter)) return []
  return type.isUnion() ? type.types.flatMap(members) : [type]
}

function isTypeReference(type: ts.Type): type is ts.TypeReference {
  return (
    'objectFlags' in type &&
    typeof type.objectFlags === 'number' &&
    Boolean(type.objectFlags & ts.ObjectFlags.Reference) &&
    'target' in type
  )
}

/** Verify the declaration comes from Effect, then read the resolved Layer type arguments. */
export function layerTypes(checker: ts.TypeChecker, expression: ts.Expression) {
  const reference = checker.getTypeAtLocation(expression)
  if (!isTypeReference(reference)) return undefined
  const symbol = reference.target.getSymbol()
  if (symbol?.getName() !== 'Layer' || !symbol.declarations?.some(node => effectFile(node, 'Layer'))) return undefined
  const [output, , input] = checker.getTypeArguments(reference)
  return {outputs: members(output), requirements: members(input)}
}
