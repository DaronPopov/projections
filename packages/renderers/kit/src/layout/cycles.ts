// Relationships that close a cycle, which no layering can run forward: self-loops, and back edges against the layers.
import type {Point} from '../edge-arrows.js'
import {compareIds, type LayoutEdge} from './model.js'
import {pixelTolerance} from '../constants.js'

/** A layout's relationships split by how they are laid out and routed (see `breakCycles`). */
export interface CycleSplit {
  /** Relationships with no cycle among them, which ELK lays out and the kit routes between the layers. */
  forward: LayoutEdge[]
  /** Relationships that would close a cycle: each target is laid out in an earlier layer than its source. */
  back: LayoutEdge[]
  /** Relationships from a card to itself. */
  loops: LayoutEdge[]
}

/**
 * Splits `edges` (in their layout order) into forward relationships, back edges and self-loops, so ELK lays out a graph
 * with no cycle and every relationship keeps a route of its own. A relationship whose cards a reference layout placed
 * (`hints`) against the layers, its target before its source along `along`, is a back edge, so a transition's steps
 * break their cycles as their union did; the rest are broken by a depth-first search from the sources, in `byOrder`'s
 * order, which makes back edges of the relationships that return to a card still on its path.
 */
export function breakCycles(
  edges: readonly LayoutEdge[],
  hints: ReadonlyMap<string, Point>,
  along: 'x' | 'y',
  byOrder: (a: string, b: string) => number,
): CycleSplit {
  const loops: LayoutEdge[] = [],
    hinted: LayoutEdge[] = [],
    rest: LayoutEdge[] = []
  for (const edge of edges) {
    const from = hints.get(edge.from),
      to = hints.get(edge.to)
    if (edge.from === edge.to) loops.push(edge)
    else if (from && to && to[along] < from[along] - pixelTolerance) hinted.push(edge)
    else rest.push(edge)
  }
  const leaving = new Map<string, LayoutEdge[]>()
  const entered = new Set<string>()
  for (const edge of rest) {
    leaving.set(edge.from, [...(leaving.get(edge.from) ?? []), edge])
    entered.add(edge.to)
  }
  for (const list of leaving.values()) {
    list.sort((a, b) => byOrder(a.to, b.to) || compareIds(a.kind, b.kind) || compareIds(a.id, b.id))
  }
  // 1: on the search's path; 2: done.
  const state = new Map<string, 1 | 2>()
  const closing = new Set<LayoutEdge>()
  const search = (root: string) => {
    const path: [string, number][] = [[root, 0]]
    state.set(root, 1)
    for (let top = path.at(-1); top; top = path.at(-1)) {
      const edge = (leaving.get(top[0]) ?? [])[top[1]++]
      if (!edge) {
        state.set(top[0], 2)
        path.pop()
        continue
      }
      const seen = state.get(edge.to)
      if (seen === 1) closing.add(edge)
      else if (seen === undefined) {
        state.set(edge.to, 1)
        path.push([edge.to, 0])
      }
    }
  }
  const ids = [...new Set(rest.flatMap(edge => [edge.from, edge.to]))].toSorted(byOrder)
  for (const id of ids) if (!entered.has(id) && !state.has(id)) search(id)
  for (const id of ids) if (!state.has(id)) search(id)
  return {forward: rest.filter(edge => !closing.has(edge)), back: [...hinted, ...rest.filter(edge => closing.has(edge))], loops}
}
