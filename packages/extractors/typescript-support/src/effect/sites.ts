import ts from 'typescript'
import {effectFile, isEffect, symbolAt} from './types.js'

/**
 * How often a provision runs, which is how often Effect builds the Layers it provides: once (`startup`), so they are
 * app-wide, on every `call` of its function, or as part of a `deferred` Effect value that can be run again.
 */
export type Provision = 'startup' | 'call' | 'deferred'

interface Reference {
  node: ts.Identifier
  checker: ts.TypeChecker
}

/**
 * Where provisions run. A provision at module top level is treated as startup unless it produces an exported Effect.
 * A provision also runs at startup in a function the project only ever
 * calls directly from such code, as a `main` bootstrap is. Any other function (a handler passed to a server, an
 * exported function the project never calls itself, a method) may run many times, and its provision with it. A
 * function passed to Effect (`Effect.gen`, `Layer.effect`) is part of the program it builds, so it runs when that does.
 */
export class Sites {
  /** Every identifier in the project's sources, by name, to find a function's references. */
  private readonly references = new Map<string, Reference[]>()
  private readonly known = new Map<ts.Node, Provision>()

  note(node: ts.Identifier, checker: ts.TypeChecker): void {
    const list = this.references.get(node.text) ?? []
    list.push({node, checker})
    this.references.set(node.text, list)
  }

  runs(site: ts.Node, checker: ts.TypeChecker): Provision {
    return this.context(site, checker, new Set())
  }

  private context(node: ts.Node, checker: ts.TypeChecker, visiting: Set<ts.Node>): Provision {
    for (let current = node.parent; !ts.isSourceFile(current); current = current.parent) {
      if (exportedEffect(checker, current)) return 'deferred'
      if (!ts.isFunctionLike(current) || passedToEffect(checker, current)) continue
      return this.function(current, checker, visiting)
    }
    return 'startup'
  }

  private function(node: ts.SignatureDeclaration, checker: ts.TypeChecker, visiting: Set<ts.Node>): Provision {
    const known = this.known.get(node)
    if (known) return known
    // A function that reaches itself again is called more than once.
    if (visiting.has(node)) return 'call'
    visiting.add(node)
    const calls = this.callsOf(node, checker)
    const once = calls !== undefined && calls.length > 0 && calls.every(call => this.context(call, checker, visiting) === 'startup')
    const provision: Provision = once ? 'startup' : 'call'
    this.known.set(node, provision)
    return provision
  }

  /** The direct calls of a named function, or nothing when it is also used as a value (passed, stored or exported). */
  private callsOf(node: ts.SignatureDeclaration, checker: ts.TypeChecker): ts.Identifier[] | undefined {
    const name = functionName(node)
    const symbol = name && symbolAt(checker, name)
    if (!name || !symbol) return undefined
    const uses = (this.references.get(name.text) ?? []).filter(
      reference => reference.node !== name && reference.checker === checker && symbolAt(checker, reference.node) === symbol,
    )
    const direct = uses.map(reference => reference.node).filter(use => ts.isCallExpression(use.parent) && use.parent.expression === use)
    return direct.length === uses.length ? direct : undefined
  }
}

/** A top-level declaration that exports an Effect value for a caller to evaluate. */
function exportedEffect(checker: ts.TypeChecker, node: ts.Node): boolean {
  if (!ts.isVariableDeclaration(node) || !node.initializer) return false
  const statement = node.parent.parent
  return (
    ts.isVariableStatement(statement) &&
    ts.isSourceFile(statement.parent) &&
    Boolean(ts.getModifiers(statement)?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword)) &&
    isEffect(checker, node.initializer)
  )
}

/** The name a function is declared with: its own, or that of the variable it initializes. */
function functionName(node: ts.SignatureDeclaration): ts.Identifier | undefined {
  if (ts.isFunctionDeclaration(node)) return node.name
  let current: ts.Node = node
  while (ts.isParenthesizedExpression(current.parent)) current = current.parent
  const parent = current.parent
  return ts.isVariableDeclaration(parent) && parent.initializer === current && ts.isIdentifier(parent.name) ? parent.name : undefined
}

/** A function given to an Effect API, which runs it as part of the program it returns. */
function passedToEffect(checker: ts.TypeChecker, node: ts.Node): boolean {
  const call = node.parent
  if (!ts.isCallExpression(call) || !call.arguments.some(argument => argument === node)) return false
  return symbolAt(checker, call.expression)?.declarations?.some(declaration => effectFile(declaration)) ?? false
}
