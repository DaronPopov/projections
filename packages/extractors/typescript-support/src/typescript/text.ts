import path from 'node:path'
import ts from 'typescript'
import {memberName, modifiers, privateMember, uniqueSymbolName} from './symbols.js'

/** What a type's text is being rendered inside: the types and the declared symbols around it, outermost first. */
export type Trail = ReadonlySet<ts.Type | ts.Symbol>

/** Nested types rendered at most: deeper than this a type is spelled by name, or the checker's own text. */
const MAX_DEPTH = 24
/** Characters a declared type that has no public name may expand to; a longer one is spelled by name. */
export const EXPANSION_BUDGET = 320

/**
 * Renders types, signatures and members as stable declaration text. A type is spelled by name when it is exported,
 * comes from a declaration file, or is a type alias, interface, class or enum another package declares. One its own
 * package declares without exporting has no public name, so it is expanded, unless that would take more than
 * {@link EXPANSION_BUDGET} characters or it recurs inside its own expansion. Anonymous object types are expanded.
 * `local` says whether a source file belongs to the package whose API this is.
 */
export function typeText(checker: ts.TypeChecker, exported: Set<ts.Symbol>, local: (file: string) => boolean = () => true) {
  const DECLARED = ts.SymbolFlags.Interface | ts.SymbolFlags.Class | ts.SymbolFlags.TypeAlias | ts.SymbolFlags.Enum
  const typeParameters = (parameters: readonly ts.TypeParameterDeclaration[] | undefined, seen: Trail): string =>
    parameters?.length !== undefined && parameters.length > 0
      ? `<${parameters.map(parameter => `${parameter.name.text}${parameter.constraint ? ` extends ${type(checker.getTypeFromTypeNode(parameter.constraint), seen)}` : ''}${parameter.default ? ` = ${type(checker.getTypeFromTypeNode(parameter.default), seen)}` : ''}`).join(', ')}>`
      : ''
  const returns = (value: ts.Signature, seen: Trail = new Set()): string => {
    const predicate = checker.getTypePredicateOfSignature(value)
    return predicate
      ? `${predicate.kind === ts.TypePredicateKind.AssertsIdentifier || predicate.kind === ts.TypePredicateKind.AssertsThis ? 'asserts ' : ''}${predicate.kind === ts.TypePredicateKind.This || predicate.kind === ts.TypePredicateKind.AssertsThis ? 'this' : predicate.parameterName}${predicate.type ? ` is ${type(predicate.type, seen)}` : ''}`
      : type(checker.getReturnTypeOfSignature(value), seen)
  }
  const signature = (value: ts.Signature, seen: Trail = new Set()): string => {
    const declaration = signatureDeclaration(value)
    const parameters = [...(value.thisParameter ? [value.thisParameter] : []), ...value.getParameters()]
    const returnType = returns(value, seen)
    return `${typeParameters(declaration?.typeParameters, seen)}(${parameters
      .map(parameter => {
        const at = parameter.valueDeclaration ?? parameter.declarations?.[0] ?? declaration
        if (!at) return parameter.name
        const parameterDeclaration = ts.isParameter(at) ? at : undefined
        return `${parameterDeclaration?.dotDotDotToken ? '...' : ''}${parameter.name}${parameter.flags & ts.SymbolFlags.Optional || parameterDeclaration?.questionToken || parameterDeclaration?.initializer ? '?' : ''}: ${type(checker.getTypeOfSymbolAtLocation(parameter, at), seen)}`
      })
      .join(', ')}): ${returnType}`
  }
  const member = (symbol: ts.Symbol, seen: Trail = new Set()): string => {
    const at = symbol.valueDeclaration ?? symbol.declarations?.[0]
    // A mapped type's members are synthesized: they have a type but no declaration.
    const value = at ? checker.getTypeOfSymbolAtLocation(symbol, at) : checker.getTypeOfSymbol(symbol)
    const calls = value.getCallSignatures()
    const prefix = `${modifiers(symbol)} ${JSON.stringify(memberName(symbol))}${symbol.flags & ts.SymbolFlags.Optional ? '?' : ''}`.trim()
    return calls.length && symbol.flags & ts.SymbolFlags.Method
      ? calls.map(call => `${prefix}${signature(call, seen)}`).join('; ')
      : `${prefix}: ${type(value, seen)}`
  }
  const tuple = (value: ts.Type, next: Trail): string => {
    const reference = value as ts.TypeReference
    const target = reference.target as ts.TupleType
    return `${target.readonly ? 'readonly ' : ''}[${checker
      .getTypeArguments(reference)
      .map((argument, index) => {
        const flag = target.elementFlags[index] ?? ts.ElementFlags.Required
        return `${flag & (ts.ElementFlags.Rest | ts.ElementFlags.Variadic) ? '...' : ''}${type(argument, next)}${flag & ts.ElementFlags.Optional ? '?' : ''}${flag & ts.ElementFlags.Rest ? '[]' : ''}`
      })
      .join(', ')}]`
  }
  /** A declared symbol, unless it is `expand`, the declaration being written out, or an anonymous type's. */
  const declaredSymbol = (named: ts.Symbol | undefined, expand: ts.Symbol | undefined): ts.Symbol | undefined =>
    named && named !== expand && named.name !== '__type' && named.name !== '__object' ? named : undefined
  const declaredIn = (symbol: ts.Symbol, test: (source: ts.SourceFile) => boolean): boolean =>
    (symbol.declarations ?? []).some(declaration => test(declaration.getSourceFile()))
  /** Whether a symbol is always spelled by name: exported, from a declaration file, or another package's declared type. */
  const spelled = (named: ts.Symbol): boolean =>
    exported.has(named) ||
    declaredIn(named, source => source.isDeclarationFile) ||
    Boolean(named.flags & DECLARED && !declaredIn(named, source => local(source.fileName)))
  /** Whether a symbol is a type alias, interface, class or enum this package declares without exporting. */
  const hidden = (named: ts.Symbol): boolean => !spelled(named) && Boolean(named.flags & DECLARED)
  const reference = (value: ts.Type, named: ts.Symbol, next: Trail, recurring = false): string => {
    // An alias takes its own arguments, never those of the type it stands for (`type Names = Array<string>`).
    const arguments_ =
      named === value.aliasSymbol
        ? (value.aliasTypeArguments ?? [])
        : value.flags & ts.TypeFlags.Object && (value as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference
          ? checker.getTypeArguments(value as ts.TypeReference)
          : []
    // A recurring type's arguments that are recurring too (a type that is its own argument) are spelled by name alone.
    const argument = (item: ts.Type): string =>
      recurring && next.has(item) ? (item.aliasSymbol?.name ?? symbolOf(item)?.name ?? 'recursive') : type(item, next)
    return `${named.name}${arguments_.length ? `<${arguments_.map(argument).join(', ')}>` : ''}`
  }
  const object = (value: ts.Type, next: Trail): string => {
    const parts = value
      .getProperties()
      .filter(symbol => !privateMember(symbol))
      .map(symbol => member(symbol, next))
    parts.push(
      ...checker
        .getIndexInfosOfType(value)
        .map(info => `${info.isReadonly ? 'readonly ' : ''}[key: ${type(info.keyType, next)}]: ${type(info.type, next)}`),
    )
    // Property order is irrelevant, but overload order controls resolution and inference.
    const calls = value.getCallSignatures().map(call => signature(call, next))
    const constructs = value.getConstructSignatures().map(call => `new ${signature(call, next)}`)
    return `{ ${[...parts.toSorted(), ...calls, ...constructs].join('; ')} }`
  }
  // The compiler printer handles conditional/mapped/template-literal and primitive types.
  // It is tokenized to erase formatting; quoted import paths are normalized separately.
  const printed = (value: ts.Type): string =>
    checker
      .typeToString(value, undefined, ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.InTypeAlias)
      .replaceAll(
        /import\("([^"]+)"\)/gu,
        (_match, module: string) =>
          `import(${JSON.stringify(path.isAbsolute(module) ? path.basename(module).replace(/\.[cm]?[jt]sx?$/u, '') : module)})`,
      )
  /** An object type's members, or the checker's text for any other type (and for a mapped type, which it keeps whole). */
  const structure = (value: ts.Type, next: Trail): string =>
    value.flags & ts.TypeFlags.Object && !((value as ts.ObjectType).objectFlags & ts.ObjectFlags.Mapped)
      ? object(value, next)
      : printed(value)
  /** A type cut short where it recurs or nests too deep: by its declaration's name, or the checker's own text. */
  const cut = (value: ts.Type, next: Trail): string => {
    const named = declaredSymbol(value.aliasSymbol ?? symbolOf(value), undefined)
    return named ? reference(value, named, next, true) : printed(value)
  }
  /** An unexported declaration's type expanded by `render`, or by name when it recurs or the text runs past the budget. */
  const budgeted = (value: ts.Type, named: ts.Symbol, seen: Trail, next: Trail, render: (trail: Trail) => string): string => {
    if (seen.has(named)) return reference(value, named, next)
    const expanded = render(new Set(next).add(named))
    return expanded.length > EXPANSION_BUDGET ? reference(value, named, next) : expanded
  }
  /**
   * A type's text. `seen` holds the types and declared symbols being rendered around it: a type or declaration that
   * recurs, as a generic's instantiations do (`Observable<Observable<T>>`), is spelled by name instead of expanded,
   * and so is any type more than {@link MAX_DEPTH} types deep.
   */
  function type(value: ts.Type, seen: Trail = new Set(), expand?: ts.Symbol): string {
    const next = new Set(seen).add(value)
    if (seen.has(value) || seen.size > MAX_DEPTH) return cut(value, next)
    const unique = value.flags & ts.TypeFlags.UniqueESSymbol ? symbolOf(value) : undefined
    if (unique) return `typeof ${uniqueSymbolName(unique)}`
    // An alias names a union, intersection, tuple or array as well as an object: its name is what the declaration says.
    const alias = declaredSymbol(value.aliasSymbol, expand)
    if (alias && spelled(alias)) return reference(value, alias, next)
    if (alias && hidden(alias)) return budgeted(value, alias, seen, next, trail => body(value, trail, seen, expand))
    return body(value, next, seen, expand)
  }
  /** A type's text past its alias: its constituents, its literal, its elements, its declaration's name or its members. */
  function body(value: ts.Type, next: Trail, seen: Trail, expand: ts.Symbol | undefined): string {
    if (value.isUnion()) {
      return value.types
        .map(item => type(item, next))
        .toSorted()
        .join(' | ')
    }
    if (value.isIntersection()) return value.types.map(item => type(item, next)).join(' & ')
    if (value.flags & ts.TypeFlags.TypeParameter) return symbolOf(value)?.name ?? 'unknown'
    if (value.flags & ts.TypeFlags.StringLiteral) return JSON.stringify((value as ts.StringLiteralType).value)
    if (value.flags & ts.TypeFlags.NumberLiteral) return String((value as ts.NumberLiteralType).value)
    if (checker.isTupleType(value)) return tuple(value, next)
    if (checker.isArrayType(value)) {
      return `Array<${checker
        .getTypeArguments(value as ts.TypeReference)
        .map(item => type(item, next))
        .join(', ')}>`
    }
    const named = declaredSymbol(symbolOf(value), expand)
    if (named && spelled(named)) return reference(value, named, next)
    if (named && hidden(named)) return budgeted(value, named, seen, next, trail => structure(value, trail))
    // Any other object type (an anonymous one, a function's) is expanded; one that recurs gets the checker's text.
    const own = value.flags & ts.TypeFlags.Object ? symbolOf(value) : undefined
    if (own && seen.has(own)) return printed(value)
    return structure(value, own ? new Set(next).add(own) : next)
  }
  return {type, signature, member, typeParameters, returns}
}

export type TypeText = ReturnType<typeof typeText>

/** A type's symbol: anonymous and primitive types have none, whatever the compiler's types say. */
export function symbolOf(value: ts.Type): ts.Symbol | undefined {
  return value.symbol
}

/** A signature's declaration: a synthetic signature (a default constructor's, a mapped type's) has none. */
export function signatureDeclaration(value: ts.Signature): ts.SignatureDeclaration | undefined {
  return value.getDeclaration()
}
