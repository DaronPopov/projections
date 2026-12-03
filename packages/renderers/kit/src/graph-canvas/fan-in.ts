// Cards many relationships converge on (hubs) grow wide enough for each to keep its own port.
import {portInset} from '../routes/ports.js'
import type {ComparisonModel} from '../model.js'
import {classifyChange} from '../emphasis.js'
import {blockMinimum} from '../layout/blocks.js'

/** The least room between two ports on a hub's in face, so each arrowhead stands apart from the next. */
export const hubPortSpacing = 12
/** The most a hub grows, as a multiple of its width: past that its ports close up again. */
export const hubGrowth = 4

/**
 * Each card's width with room on its in face (the top, in a vertical graph) for a port per relationship into it from
 * either revision (one for all a block's cards), `hubPortSpacing` apart, up to `hubGrowth` times its width. A horizontal graph's in face is a card's
 * height, which keeps its kind's.
 */
export function fanInWidths(
  model: ComparisonModel,
  widths: ReadonlyMap<string, number>,
  orientation: 'vertical' | 'horizontal',
): ReadonlyMap<string, number> {
  if (orientation === 'horizontal') return widths
  // Every relationship between rows, in either revision, as the layout draws it: its kind and its change.
  const links = model.relationships.flatMap(row =>
    (['before', 'after'] as const).flatMap(side => {
      const relationship = row[side]
      const from = relationship && model.entityRow[side].get(relationship.from),
        to = relationship && model.entityRow[side].get(relationship.to)
      return relationship && from !== undefined && to !== undefined
        ? [{row: row.id, from, to, kind: relationship.kind, change: classifyChange(row)}]
        : []
    }),
  )
  // A block's cards (`blockMinimum` or more with the same relationships, see `GraphLayout.blocks`) send one route between
  // them into each target: they take one port.
  const ends = new Map<string, string[]>()
  for (const link of links) {
    const how = `${link.kind}\u0000${link.change}`
    ends.set(link.from, [...(ends.get(link.from) ?? []), `>${link.to}\u0000${how}`])
    ends.set(link.to, [...(ends.get(link.to) ?? []), `<${link.from}\u0000${how}`])
  }
  const signature = (id: string) => JSON.stringify([...new Set(ends.get(id))].toSorted())
  const siblings = new Map<string, number>()
  for (const id of ends.keys()) siblings.set(signature(id), (siblings.get(signature(id)) ?? 0) + 1)
  const incoming = new Map<string, Set<string>>()
  for (const link of links) {
    if (link.kind === 'contains') continue
    const route = (siblings.get(signature(link.from)) ?? 0) >= blockMinimum ? signature(link.from) : link.row
    incoming.set(link.to, (incoming.get(link.to) ?? new Set()).add(route))
  }
  const grown = new Map(widths)
  for (const [id, sources] of incoming) {
    const routes = sources.size
    const width = widths.get(id)
    if (width === undefined || routes < 2) continue
    const needed = 2 * portInset + (routes - 1) * hubPortSpacing
    if (needed > width) grown.set(id, Math.min(width * hubGrowth, needed))
  }
  return grown
}
