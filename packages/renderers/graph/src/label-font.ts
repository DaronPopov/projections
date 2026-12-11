// Which font a graph card's label is set in: words in sans, code in monospace.
import type {ComparisonModel} from '@githubnext/projections-renderer-kit'
import type {Entity} from '@githubnext/projections-schemas'
import {readsAsProse} from '@githubnext/projections-renderer-sdk/presentation'

/**
 * Whether each card's label is set as words (sans) rather than code (monospace), by the rule the `code-font` check
 * holds text to (`readsAsProse`): "Refresh upcoming and missing episodes" is words, `TmdbRefreshUpcomingEpisodes` code.
 * A card is one row of both revisions, so the font is the row's: words only when every revision's label reads as words.
 * A rename from a path to a sentence keeps one font, so a diff card's two names and a crossfade's two labels never
 * differ in font. An entity the model has no row for is read by its own label.
 */
export function labelsInWords(model: Pick<ComparisonModel, 'entities' | 'entityRow'>): (entity: Entity) => boolean {
  const rows = new Map(model.entities.map(row => [row.id, row]))
  const words = new Map(
    model.entities.map(row => [row.id, [row.before, row.after].every(side => side === undefined || readsAsProse(side.label))]),
  )
  return entity => {
    const id = model.entityRow.after.get(entity.id) ?? model.entityRow.before.get(entity.id) ?? entity.id
    return rows.has(id) ? words.get(id) === true : readsAsProse(entity.label)
  }
}
