// Which entities a graph too large to lay out whole draws: its changes, then its most connected entities; or, opened on
// one item, the item and the entities nearest it.
import type {ComparisonModel} from '../model.js'
import {compareIds} from '../layout.js'

/** What a graph canvas lays out of the rows it presents, and what it leaves out (see `graphCap`). */
export interface GraphCap {
  /** The rows laid out. */
  include: ReadonlySet<string>
  /** How many rows the view presents (every row, or those `visibleIds` names). */
  total: number
  /** How many presented rows are left out. */
  leftOut: number
  /** How many of the rows left out are changes. */
  changesLeftOut: number
  /** How many relationships the presented rows would draw that aren't drawn, an end of theirs left out. */
  relationshipsLeftOut: number
  /** The item the rows were chosen around (`around`), when it is presented: the rest are those nearest it. */
  around?: string
}

/**
 * The rows a graph lays out when it presents more than `limit`: every change first (the most connected of them when
 * they alone are more), then the most connected unchanged rows (the hubs: most distinct neighbours, then ID), each with
 * the boundaries that contain it, so the structure a reader most needs stays and the relationships among what is kept
 * are drawn. Up to `limit`, every presented row is laid out.
 *
 * Opened on one item (`around`, an entity's ID or a relationship's, whose ends it opens on), the rows are chosen by how
 * near they are to it instead, whatever the graph's size: the item, then what it connects to, then what those connect
 * to, each ring's changes and hubs first, up to `limit`, and nothing it doesn't reach. A layout of the item's
 * neighbourhood draws it among what it connects to, where a layout of the whole graph (or its hubs) puts it wherever
 * the whole graph's layers place it, far from most of its neighbours. An item nothing presented names is ignored.
 */
export function graphCap(model: ComparisonModel, limit: number, visibleIds?: ReadonlySet<string>, around?: string): GraphCap {
  const rows = model.entities.filter(row => !visibleIds || visibleIds.has(row.id))
  const presented = new Set(rows.map(row => row.id))
  const seeds = around === undefined ? [] : aroundRows(model, around, presented)
  if (rows.length <= limit && !seeds.length) {
    return {include: presented, total: rows.length, leftOut: 0, changesLeftOut: 0, relationshipsLeftOut: 0}
  }
  const neighbours = new Map<string, Set<string>>()
  const parents = new Map<string, Set<string>>()
  const add = (map: Map<string, Set<string>>, key: string, value: string) => map.set(key, (map.get(key) ?? new Set()).add(value))
  // Each relationship the whole view would draw, by its ends in every revision that has it: a transition draws one only
  // when all of them are laid out (see `transitionTiming`).
  const links: [string, string][][] = []
  for (const change of model.relationships) {
    const ends = (['before', 'after'] as const).flatMap(side => {
      const relationship = change[side]
      if (!relationship) return []
      const row = (id: string) => model.entityRow[side].get(id) ?? id
      return [{ends: [row(relationship.from), row(relationship.to)] as [string, string], contains: relationship.kind === 'contains'}]
    })
    if (!ends.every(({ends: [from, to]}) => presented.has(from) && presented.has(to))) continue
    links.push(ends.map(side => side.ends))
    for (const side of ends) {
      const [from, to] = side.ends
      if (from === to) continue
      add(neighbours, from, to)
      add(neighbours, to, from)
      // Either revision's boundary, so the cap is the same whichever way the comparison runs.
      if (side.contains) add(parents, to, from)
    }
  }
  const degree = (id: string) => neighbours.get(id)?.size ?? 0
  const changed = new Set(rows.filter(row => row.status !== 'unchanged').map(row => row.id))
  const distance = seeds.length ? distances(seeds, neighbours) : undefined
  const near = (id: string) => distance?.get(id) ?? Infinity
  const ranked = [...presented]
    // Around an item, only what it reaches, nearest first.
    .filter(id => !distance || distance.has(id))
    .toSorted((a, b) => near(a) - near(b) || Number(changed.has(b)) - Number(changed.has(a)) || degree(b) - degree(a) || compareIds(a, b))
  const include = new Set<string>()
  for (const id of ranked) {
    if (include.size >= limit) break
    // A row comes with every boundary that holds it, in either revision, when they all fit.
    const chain = new Set<string>()
    const pending = [id]
    for (let at = pending.pop(); at !== undefined; at = pending.pop()) {
      if (include.has(at) || chain.has(at)) continue
      chain.add(at)
      pending.push(...(parents.get(at) ?? []))
    }
    if (include.size + chain.size <= limit) for (const member of chain) include.add(member)
  }
  return {
    include,
    total: rows.length,
    leftOut: rows.length - include.size,
    changesLeftOut: [...changed].filter(id => !include.has(id)).length,
    relationshipsLeftOut: links.filter(sides => !sides.every(([from, to]) => include.has(from) && include.has(to))).length,
    ...(seeds.length && around !== undefined ? {around} : {}),
  }
}

/** The presented rows an item opens on: the entity it names, or the ends of the relationship it names. */
function aroundRows(model: ComparisonModel, id: string, presented: ReadonlySet<string>): string[] {
  if (presented.has(id)) return [id]
  const change = model.relationships.find(row => row.id === id)
  if (!change) return []
  const ends = (['before', 'after'] as const).flatMap(side => {
    const relationship = change[side]
    if (!relationship) return []
    const row = (end: string) => model.entityRow[side].get(end) ?? end
    return [row(relationship.from), row(relationship.to)]
  })
  return [...new Set(ends)].filter(end => presented.has(end))
}

/** How many relationships away from `seeds` each row it reaches is, either way along them. */
function distances(seeds: readonly string[], neighbours: ReadonlyMap<string, ReadonlySet<string>>): Map<string, number> {
  const found = new Map<string, number>(seeds.map(id => [id, 0]))
  for (let ring = [...seeds], step = 1; ring.length; step += 1) {
    const next: string[] = []
    for (const id of ring) {
      for (const other of neighbours.get(id) ?? []) {
        if (found.has(other)) continue
        found.set(other, step)
        next.push(other)
      }
    }
    ring = next
  }
  return found
}
