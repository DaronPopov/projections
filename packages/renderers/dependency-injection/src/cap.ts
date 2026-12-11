// Which cards a composition too large to draw whole draws: its changes, then the cards they link to, then the most
// connected of the rest. Only those are laid out, so the layout never places a card it doesn't draw.
import {compareIds} from '@githubnext/projections-renderer-kit'
import {diUnitLimit} from './constants.js'

/** What a composition draws of the units both revisions have, and what it leaves out (see `diCap`). */
export interface DiCap {
  /** The units drawn, laid out and routed, in the order they were given. */
  ids: string[]
  /** How many units both revisions have. */
  total: number
  /** How many of the units left out are changes: none unless the changes alone are more than the limit. */
  changesLeftOut: number
}

/**
 * How near a unit is to the comparison's changes, in the order the cap keeps them: changed, in a module the person
 * opened (`foldModules`), linked to a change, other.
 */
const nearnessOrder = ['changed', 'opened', 'linked', 'other'] as const
type Nearness = (typeof nearnessOrder)[number]

/**
 * The units a composition draws when both revisions together have more than `limit`, chosen before anything is laid out:
 * every changed unit first (`changed`: one whose parts changed, or that gained or lost a dependency), then the units a
 * change links to, so its arrows have both their cards, then the rest; within each, the most connected first (most
 * distinct neighbours along `links`, in either revision), then by ID. So the limit leaves out only unchanged units
 * unless the changes alone are more, and the layout, the arrows' routes and the cards' text are worked out only for the
 * units drawn: a container of thousands of registrations costs what `limit` cards cost. Up to `limit`, every unit is
 * drawn. The units keep the order of `ids`, which the layout's own order starts from.
 */
export function diCap(
  ids: readonly string[],
  changed: ReadonlySet<string>,
  links: readonly {from: string; to: string}[],
  limit: number = diUnitLimit,
  /** Units in modules the person opened: kept after the changes, before everything else. */
  opened: ReadonlySet<string> = new Set(),
): DiCap {
  if (ids.length <= limit) return {ids: [...ids], total: ids.length, changesLeftOut: 0}
  const present = new Set(ids)
  const neighbours = new Map<string, Set<string>>()
  const add = (from: string, to: string) => neighbours.set(from, (neighbours.get(from) ?? new Set()).add(to))
  for (const {from, to} of links) {
    if (from === to || !present.has(from) || !present.has(to)) continue
    add(from, to)
    add(to, from)
  }
  const nearness = (id: string): Nearness => {
    if (changed.has(id)) return 'changed'
    if (opened.has(id)) return 'opened'
    for (const neighbour of neighbours.get(id) ?? []) if (changed.has(neighbour)) return 'linked'
    return 'other'
  }
  const rank = new Map(ids.map(id => [id, nearnessOrder.indexOf(nearness(id))]))
  const rankOf = (id: string) => rank.get(id) ?? nearnessOrder.length
  const degree = (id: string) => neighbours.get(id)?.size ?? 0
  const ranked = ids.toSorted((a, b) => rankOf(a) - rankOf(b) || degree(b) - degree(a) || compareIds(a, b))
  const kept = new Set(ranked.slice(0, limit))
  return {
    ids: ids.filter(id => kept.has(id)),
    total: ids.length,
    changesLeftOut: ids.filter(id => changed.has(id) && !kept.has(id)).length,
  }
}
