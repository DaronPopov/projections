import {followContext, type ComparisonModel} from '@githubnext/projections-renderer-kit'
import {dependencyGraph, type DependencyGraph} from './graph.js'
import {targetsKind} from './fold.js'
import {sideOf} from './kinds.js'

/**
 * What the Changes scope keeps beside a dependency graph's changes: the path that pulls each one in, from the
 * workspace.
 *
 * - A changed package keeps one path: the one its card or the fold that counts it hangs from (`primaryPath`). Its
 *   other dependents stay out of the picture, counted on that fold instead (`hiddenReach`), so a bot's bump of a
 *   package many direct dependencies share draws a few cards rather than every one of them. A package no root reaches
 *   has no such path, and never folds: it keeps everything that depends on it.
 * - A changed dependency keeps what depends on the package that declares it. The package it points at is drawn as its
 *   end, without its other dependents, which have nothing to do with the change.
 *
 * The Changes view's All scope and the fold's expansion still show everything.
 */
export function dependencyContext(all: ComparisonModel, changes: ReadonlySet<string>): Set<string> {
  const graph = dependencyGraph(all)
  const between = edgesBetween(graph)
  const kept = new Set<string>()
  const dependents = new Set<string>()
  for (const row of all.entities) {
    if (!changes.has(row.id)) continue
    const path = primaryPath(graph, between, row.id)
    if (path === undefined) dependents.add(row.id)
    else for (const id of path) kept.add(id)
  }
  for (const row of all.relationships) {
    if (!changes.has(row.id)) continue
    for (const side of ['before', 'after'] as const) {
      const item = row[side]
      const from = item && all.entityRow[side].get(item.from)
      if (from !== undefined) dependents.add(from)
    }
  }
  for (const id of followContext(all, dependents, {incoming: () => true})) kept.add(id)
  return kept
}

/**
 * The rows on a package's primary path, without the package: the packages that first pull it in, nearest the roots and
 * then by ID (the graph's breadth-first `parent`), up to a root, and the dependency relationships between them. This is
 * the path whose last shown card counts the package when it folds (`collapse`). The root it ends at keeps the roots
 * that own it (`rootOwners`). Undefined for a package no root reaches.
 */
function primaryPath(graph: DependencyGraph, between: ReadonlyMap<string, readonly string[]>, id: string): string[] | undefined {
  if (!graph.depth.has(id)) return undefined
  const path: string[] = []
  let top = id
  for (let child = id, up = graph.parent.get(id); up !== undefined && up !== id; child = up, up = graph.parent.get(up)) {
    path.push(up, ...(between.get(`${up}\n${child}`) ?? []))
    top = up
  }
  return [...path, ...rootOwners(graph, top)]
}

/**
 * The roots that own a root, and the relationships from them: a NuGet project, which targets its framework (`targets`),
 * whose card the framework is drawn on (`foldTargetFrameworks`) and named by. Without it, a framework would read as a
 * bare `net9.0`.
 */
function rootOwners(graph: DependencyGraph, root: string): string[] {
  return graph.edges.flatMap(row =>
    graph
      .endpoints(row)
      .filter(({to}) => to === root && sideOf(row).kind === targetsKind)
      .flatMap(({from}) => [from, row.id]),
  )
}

/** The dependency relationships between each two rows, in either revision, by `from` and `to` joined by a line break. */
function edgesBetween(graph: DependencyGraph): Map<string, string[]> {
  const between = new Map<string, string[]>()
  for (const row of graph.edges) {
    for (const {from, to} of graph.endpoints(row)) {
      const key = `${from}\n${to}`
      const rows = between.get(key) ?? []
      if (!rows.includes(row.id)) between.set(key, [...rows, row.id])
    }
  }
  return between
}

/**
 * The direct dependencies that reach each package, through any path, that a view leaves out (`shown` doesn't have):
 * what a fold counting a changed package says about the dependents the Changes scope didn't draw (`dependencyContext`).
 * Read on the whole comparison, so it is the same whatever the scope keeps. Packages reached by none are left out.
 */
export function hiddenReach(whole: ComparisonModel, ids: Iterable<string>, shown: ReadonlySet<string>): Map<string, string[]> {
  const graph = dependencyGraph(whole)
  const dependents = new Map<string, string[]>()
  for (const row of graph.edges) {
    for (const {from, to} of graph.endpoints(row)) dependents.set(to, [...(dependents.get(to) ?? []), from])
  }
  const reach = new Map<string, string[]>()
  for (const id of ids) {
    const above = new Set<string>()
    for (let stack = [id], next = stack.pop(); next !== undefined; next = stack.pop()) {
      for (const from of dependents.get(next) ?? []) {
        if (above.has(from)) continue
        above.add(from)
        stack.push(from)
      }
    }
    const hidden = [...above].filter(from => graph.direct.has(from) && !shown.has(from))
    if (hidden.length) reach.set(id, hidden)
  }
  return reach
}
