import type {Relationship} from '@githubnext/projections-schemas'
import type {EntityChange} from '@githubnext/projections-renderer-sdk/presentation'
import {compareIds} from '@githubnext/projections-renderer-kit'
import type {DependencyGraph} from './graph.js'
import type {Paths} from './model.js'

/**
 * The edges drawn between shown rows: every one, or with `primary` paths each package's primary path and every edge
 * added or removed. Also each shown row's neighbours, every edge included, and its dependents whose edges to it are drawn
 * (`connected`).
 */
export function shownEdges({edges, endpoints, sideEndpoints, roots, rootSet}: DependencyGraph, visible: ReadonlySet<string>, paths: Paths) {
  const between = (row: EntityChange<Relationship>) => endpoints(row).every(({from, to}) => visible.has(from) && visible.has(to))
  const neighbors = new Map<string, {dependents: string[]; dependencies: string[]}>(
    [...visible].map(id => [id, {dependents: [], dependencies: []}]),
  )
  for (const row of edges.filter(between)) {
    for (const {from, to} of endpoints(row)) {
      const source = neighbors.get(from)!,
        target = neighbors.get(to)!
      if (!source.dependencies.includes(to)) source.dependencies.push(to)
      if (!target.dependents.includes(from)) target.dependents.push(from)
    }
  }
  for (const entry of neighbors.values()) {
    entry.dependents.sort(compareIds)
    entry.dependencies.sort(compareIds)
  }
  // Primary paths: breadth-first from the roots over shown packages, in ID order, so each package keeps the edge from
  // the package that first pulls it in. Packages no root reaches keep every edge.
  const primary = new Map<string, string>()
  if (paths === 'primary') {
    const reached = new Set(roots.filter(id => visible.has(id)))
    for (let queue = [...reached], index = 0; index < queue.length; index += 1) {
      const id = queue[index]!
      for (const child of neighbors.get(id)?.dependencies ?? []) {
        if (!reached.has(child) && !rootSet.has(child)) {
          reached.add(child)
          primary.set(child, id)
          queue.push(child)
        }
      }
    }
  }
  const onPath = (row: EntityChange<Relationship>) =>
    paths === 'all' ||
    row.status === 'added' ||
    row.status === 'removed' ||
    endpoints(row).some(({from, to}) => !primary.has(to) || primary.get(to) === from)
  const onShownPath = edges.filter(row => between(row) && onPath(row))
  // A package whose every edge in a revision would be left out (a second workspace member that uses only a package
  // another pulls in first) would stand apart there, connected to nothing: it keeps its edges.
  // Each revision on its own, so an edge only one of them has never stands in for the other's.
  const linkedIn = (side: 'before' | 'after') =>
    new Set(onShownPath.flatMap(row => sideEndpoints(row, side).flatMap(({from, to}) => [from, to])))
  const linked = {before: linkedIn('before'), after: linkedIn('after')}
  const orphaned = (row: EntityChange<Relationship>) =>
    (['before', 'after'] as const).some(side => sideEndpoints(row, side).some(({from}) => !linked[side].has(from)))
  const shown = paths === 'all' ? onShownPath : edges.filter(row => between(row) && (onPath(row) || orphaned(row)))
  const connected = new Map<string, Set<string>>()
  for (const row of shown) for (const {from, to} of endpoints(row)) connected.set(to, (connected.get(to) ?? new Set()).add(from))
  return {shown, neighbors, connected}
}

/**
 * Each shown row's dependents, in either revision of `graph`, that the view doesn't visibly connect to it: whose card
 * isn't drawn (`visible`, or the card a row is drawn on, `cardOf`), being folded into a summary card or, when `graph` is
 * the whole comparison, left out by a Changes scope; or whose edge to it isn't drawn (`connected`, from `shownEdges`),
 * as primary paths leave out. A project folded onto the card of the framework it targets is connected to it. In ID
 * order; rows with none are left out.
 */
export function hiddenDependents(
  {edges, endpoints}: DependencyGraph,
  visible: ReadonlySet<string>,
  cardOf: ReadonlyMap<string, string>,
  connected: ReadonlyMap<string, ReadonlySet<string>>,
): Map<string, string[]> {
  const linked = (from: string, to: string) => {
    const card = cardOf.get(from) ?? from
    return card === to || connected.get(to)?.has(card) === true
  }
  const hidden = new Map<string, Set<string>>()
  for (const row of edges) {
    for (const {from, to} of endpoints(row)) {
      if (visible.has(to) && !linked(from, to)) hidden.set(to, (hidden.get(to) ?? new Set()).add(from))
    }
  }
  return new Map([...hidden].toSorted(([a], [b]) => compareIds(a, b)).map(([id, from]) => [id, [...from].toSorted(compareIds)]))
}
