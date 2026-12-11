import ts from 'typescript'
import {effectFile, symbolAt} from './types.js'

/**
 * How often a provision runs, which is how often Effect builds the Layers it provides: once (`startup`), so they are
 * app-wide, or on every `call` of the function it is written in, so they are scoped to that call.
 */
export type Provision = 'startup' | 'call'

interface Reference {
  node: ts.Identifier
  checker: ts.TypeChecker
}

/**
 * Where provisions run. A provision at module top level runs once. So does one in a function the project calls exactly
 * once, directly from such code, as a `main` bootstrap is. Any other function (a handler passed to a server, an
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
    // Each call builds the function's provisions again, so only a single call site runs them once.
    const once = calls?.length === 1 && calls.every(call => this.context(call, checker, visiting) === 'startup')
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
