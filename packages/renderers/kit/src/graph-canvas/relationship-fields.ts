// A modified relationship's changes as field lines on the card it points to (see `GraphCanvasProps.changedRelationshipFields`).
import type {Entity, Relationship} from '@githubnext/projections-schemas'
import type {EntityChange} from '@githubnext/projections-renderer-sdk/presentation'
import type {ComparisonModel} from '../model.js'
import type {FieldLine} from '../diff/lines.js'
import {relationshipLines} from '../diff/relationship-lines.js'
import {declaredKindLabels, kindsAmbiguous} from './edge-labels.js'

/**
 * How many kinds of relationship join each pair of rows one way (`from`, then `to`, as `JSON.stringify([from, to])`):
 * the most in either revision, so a relationship whose kind changed doesn't count as two.
 */
export function kindsBetween(model: Pick<ComparisonModel, 'relationships' | 'entityRow'>): Map<string, number> {
  const most = new Map<string, number>()
  for (const side of ['before', 'after'] as const) {
    const rows = model.entityRow[side]
    const kinds = new Map<string, Set<string>>()
    for (const row of model.relationships) {
      const relationship = row[side]
      if (!relationship) continue
      const pair = JSON.stringify([rows.get(relationship.from) ?? relationship.from, rows.get(relationship.to) ?? relationship.to])
      kinds.set(pair, (kinds.get(pair) ?? new Set()).add(relationship.kind))
    }
    for (const [pair, found] of kinds) most.set(pair, Math.max(most.get(pair) ?? 0, found.size))
  }
  return most
}

/** Whether any two cards are joined by relationships whose kinds the drawing must name (`kindsAmbiguous`). */
export function ambiguousPairs(model: Pick<ComparisonModel, 'relationships' | 'entityRow'>): boolean {
  return [...kindsBetween(model).values()].some(kinds => kindsAmbiguous(kinds))
}

/**
 * Each card's lines for the modified relationships into it, by the card's row: what changed in each relationship
 * (`relationshipLines`, or `pick`'s lines), its key led by the card it comes from (`← checkout version`) and marked as
 * the relationship's (`FieldLine.of`). Where the edge label rule names the kinds joining two cards (`kindsAmbiguous`:
 * an Aspire resource that both references and waits for another), the key names the kind too, by its declared label
 * (`declaredKindLabels`), else its identifier as written (`← webfrontend (waits for) conditional`), so their lines
 * tell them apart; a card one kind joins needs no kind. A
 * relationship whose ends moved to other rows is drawn as its old and new routes instead (an end renamed within its row
 * hasn't moved), and one into a card the model doesn't draw has none.
 */
export function relationshipFieldLines(
  model: Pick<ComparisonModel, 'entities' | 'relationships' | 'entityRow'> & Partial<Pick<ComparisonModel, 'before' | 'after'>>,
  pick: (row: EntityChange<Relationship>) => readonly FieldLine[] | undefined = relationshipLines,
): Map<string, FieldLine[]> {
  const rows = new Map<string, EntityChange<Entity>>(model.entities.map(row => [row.id, row]))
  const lines = new Map<string, FieldLine[]>()
  const kinds = kindsBetween(model)
  const kindLabel = declaredKindLabels(model)
  for (const row of model.relationships) {
    const {before, after} = row
    if (row.status !== 'modified' || !before || !after) continue
    // Its ends as the model's rows: an end renamed to the same row (a declared rename) hasn't moved.
    const target = model.entityRow.after.get(after.to)
    const source = model.entityRow.after.get(after.from)
    if (model.entityRow.before.get(before.from) !== source || model.entityRow.before.get(before.to) !== target) continue
    if (target === undefined || !rows.has(target)) continue
    const found = pick(row)
    if (found === undefined || found.length === 0) continue
    const from = source === undefined ? after.from : (rows.get(source)?.after?.label ?? after.from)
    const named = kindsAmbiguous(kinds.get(JSON.stringify([source ?? after.from, target])) ?? 0)
    const lead = named ? `← ${from} (${kindLabel(after.kind) ?? after.kind})` : `← ${from}`
    const own = lines.get(target) ?? []
    for (const line of found) own.push({...line, key: `${lead} ${line.key}`, of: [row.id]})
    lines.set(target, own)
  }
  return lines
}
