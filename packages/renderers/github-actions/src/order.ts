// The order the layout keeps: jobs alike wrapped together, and in a comparison each layer's changed jobs first.
import {isChanged, type GraphLayout, type LayoutEdge, type Point} from '@githubnext/projections-renderer-kit'
import type {Entity} from '@githubnext/projections-schemas'
import type {EntityChange} from '@githubnext/projections-renderer-sdk/presentation'
import type {Size} from './stage.js'

/**
 * Jobs that share every relationship (the same jobs before and after them, drawn alike), two or more of them, by a
 * block ID: the layout wraps each group into a grid in its layer, as the kit wraps larger groups of its own accord, so
 * a workflow of many parallel jobs fits its width rather than standing them all in one row.
 */
export function alike(rows: readonly EntityChange<Entity>[], edges: readonly LayoutEdge[]): Map<string, string[]> {
  const ends = new Map<string, string[]>()
  for (const edge of edges) {
    const how = `${edge.kind} ${edge.bundle ?? ''}`
    ends.set(edge.from, [...(ends.get(edge.from) ?? []), `>${edge.to} ${how}`])
    ends.set(edge.to, [...(ends.get(edge.to) ?? []), `<${edge.from} ${how}`])
  }
  const groups = new Map<string, string[]>()
  for (const row of rows) {
    const signature = JSON.stringify((ends.get(row.id) ?? []).toSorted())
    groups.set(signature, [...(groups.get(signature) ?? []), row.id])
  }
  return new Map([...groups.values()].filter(ids => ids.length >= 2).map(ids => [`gha-alike:${ids[0]}`, ids]))
}

/**
 * Hints that keep `layout`'s layers and put each layer's changed cards before the rest, each part in the order it had,
 * and its blocks of alike cards without the changed ones, which stand on their own; or nothing when every layer
 * already reads that way. A block moves as one, its cards in their order.
 */
export function changesFirst(
  layout: GraphLayout,
  rows: readonly EntityChange<Entity>[],
  sizes: Map<string, Size>,
): {hints: Map<string, Point>; blocks: Map<string, string[]>} | undefined {
  const changed = new Set(rows.filter(isChanged).map(row => row.id))
  const blocks = new Map([...layout.blocks].map(([id, block]) => [id, block.members.filter(member => !changed.has(member))]))
  const blocked = new Set([...blocks.values()].flat())
  // A changed card leaving its block reorders the layer.
  let moved = [...layout.blocks].some(([id, block]) => blocks.get(id)?.length !== block.members.length)
  // A card a block held keeps the block's place and its own place in the block's reading order, which its point loses
  // when the block wraps it to another line.
  const heldBy = new Map(
    [...layout.blocks.values()].flatMap(block => block.members.map((member, ordinal) => [member, {x: block.x, ordinal}] as const)),
  )
  // Each unit (a card, or a block's cards) with where it sits: its middle across, and its extent down.
  const units = [
    ...[...layout.blocks].map(([id, block]) => ({
      ids: blocks.get(id) ?? [],
      x: block.x,
      ordinal: 0,
      top: block.y - block.height / 2,
      bottom: block.y + block.height / 2,
      changed: false,
    })),
    ...rows.flatMap(row => {
      const point = layout.points.get(row.id)
      const height = sizes.get(row.id)?.height ?? 0
      const held = heldBy.get(row.id)
      return point && !blocked.has(row.id)
        ? [
            {
              ids: [row.id],
              x: held?.x ?? point.x,
              ordinal: held?.ordinal ?? 0,
              top: point.y - height / 2,
              bottom: point.y + height / 2,
              changed: changed.has(row.id),
            },
          ]
        : []
    }),
  ].toSorted((a, b) => a.top - b.top)
  // A layer: units whose extents overlap, top to bottom.
  const layers: (typeof units)[] = []
  for (const unit of units) {
    const layer = layers.at(-1)
    if (layer && unit.top < Math.max(...layer.map(item => item.bottom))) layer.push(unit)
    else layers.push([unit])
  }
  const hints = new Map<string, Point>()
  for (const [index, layer] of layers.entries()) {
    const placed = layer.toSorted((a, b) => a.x - b.x || a.ordinal - b.ordinal)
    const ordered = placed.toSorted((a, b) => Number(b.changed) - Number(a.changed))
    if (ordered.some((unit, position) => unit !== placed[position])) moved = true
    for (const [position, unit] of ordered.entries()) {
      for (const [rank, id] of unit.ids.entries()) hints.set(id, {x: position + rank / unit.ids.length / 2, y: index})
    }
  }
  return moved ? {hints, blocks} : undefined
}
