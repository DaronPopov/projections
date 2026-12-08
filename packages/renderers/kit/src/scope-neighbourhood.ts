// The neighbourhood a modified card keeps in a subset canvas's Changes scope: its unchanged links and the cards they
// reach, as context.
import {isContainment, isScopeChange} from '@githubnext/projections-renderer-sdk/presentation'
import type {ComparisonModel} from './model.js'
import type {ScopedParts} from './scope.js'
import {sides} from './scope-parts.js'

/**
 * The neighbourhood a modified card keeps in a subset canvas's Changes scope: every unchanged relationship from or to an
 * entity the comparison modified (one both revisions have, whose status or identity changed), with the entity at its
 * other end, in either revision. So a modified card keeps the links that say what it touches (an endpoint's
 * `IRepository → CatalogItem`, a service's `applies → Specification`), with the cards they reach; both are unchanged
 * items, so they are drawn neutral, as context, and only the modified card carries its change's colour. An added or
 * removed card needs none of this: its relationships are changes too, which bring their ends (`changeContext`).
 *
 * The neighbourhood is one step: a neighbour brings its containers (`placingContext`), never its own neighbours.
 * Containment isn't a link: a card's container comes with `placingContext` and its parts with the canvas's `parts`
 * policy. Where a canvas draws parts inside their card (`parts` `whole` or `fold`), a link between two parts of one
 * container is that card's own structure (a column and its table's key), not a neighbour. Returns the row IDs, entities
 * and relationships, that `shown` doesn't hold.
 */
export function modifiedNeighbourhood(
  model: ComparisonModel,
  changes: ReadonlySet<string>,
  shown: ReadonlySet<string>,
  parts: ScopedParts = 'omit',
): Set<string> {
  const found = new Set<string>()
  const modified = new Set(
    model.entities.filter(row => changes.has(row.id) && row.before !== undefined && row.after !== undefined).map(row => row.id),
  )
  if (!modified.size) return found
  const add = (id: string) => {
    if (!shown.has(id)) found.add(id)
  }
  for (const side of sides) {
    const contains = isContainment(model[side])
    const rowOf = model.entityRow[side]
    // Each part's container, where the canvas draws parts inside their card.
    const container = new Map<string, string>()
    if (parts !== 'omit') {
      for (const relationship of model[side].relationships) {
        const from = rowOf.get(relationship.from),
          to = rowOf.get(relationship.to)
        if (from !== undefined && to !== undefined && contains(relationship)) container.set(to, from)
      }
    }
    for (const row of model.relationships) {
      const item = row[side]
      if (!item || isScopeChange(row) || contains(item)) continue
      const from = rowOf.get(item.from),
        to = rowOf.get(item.to)
      if (from === undefined || to === undefined || from === to) continue
      const outer = container.get(from)
      if (outer !== undefined && outer === container.get(to)) continue
      for (const [end, other] of [
        [from, to],
        [to, from],
      ] as const) {
        if (!modified.has(end)) continue
        add(row.id)
        add(other)
      }
    }
  }
  return found
}
