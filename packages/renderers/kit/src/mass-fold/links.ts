// Folding mass changes: the relationships to what folds.
import {isContainment} from '@githubnext/projections-renderer-sdk/presentation'
import type {Extraction} from '@githubnext/projections-schemas'
import type {ComparisonModel} from '../model.js'
import {sides, type Side} from '../scope-parts.js'
import {massFoldPrefix} from './model.js'
import type {Folding} from './groups.js'
import {presenceStatus} from '../policy/presence.js'

/**
 * The relationships that stay, with the folds' links added to `folding`: a relationship among one fold's items is the
 * card's, its container holding an item is the card's own containment, and one to an item that stays is drawn once
 * from the card for each other end, kind and direction.
 */
export function foldRelationships<X extends Extraction>(
  model: ComparisonModel<X>,
  folding: Folding<X>,
): ComparisonModel<X>['relationships'] {
  const kept: ComparisonModel<X>['relationships'] = []
  const merged = new Map<string, {rows: string[]; ends: Partial<Record<Side, {kind: string; from: string; to: string}>>}>()
  const containment = {before: isContainment(model.before), after: isContainment(model.after)}
  const hiddenEntities = new Map(folding.hidden)
  const present = (fold: string, row: string) => {
    const presents = folding.folds.get(fold)?.presents
    if (presents && !presents.includes(row)) presents.push(row)
  }
  for (const row of model.relationships) {
    const touched = sides.flatMap(side => {
      const item = row[side]
      return item && [item.from, item.to].some(end => hiddenEntities.has(model.entityRow[side].get(end) ?? '')) ? [{side, item}] : []
    })
    if (!touched.length) kept.push(row)
    // A revision whose ends all stay keeps the row, with that revision alone (a relationship rewired from a folded
    // item to one that stays is still drawn where it now goes); the folded revision goes to the fold.
    const untouched = sides.filter(side => row[side] && !touched.some(each => each.side === side))
    const [stays] = untouched
    if (touched.length && stays) {
      kept.push({
        id: row.id,
        [stays]: row[stays],
        status: stays === 'after' ? 'added' : 'removed',
        correspondence: row.correspondence ?? 'exact',
      })
    }
    for (const {side, item} of touched) {
      const fromRow = model.entityRow[side].get(item.from) ?? ''
      const from = hiddenEntities.get(fromRow)
      const to = hiddenEntities.get(model.entityRow[side].get(item.to) ?? '')
      const holder = to === undefined ? undefined : folding.holders.get(to)
      // The fold's own link: a link inside one fold is that fold's; one from a fold's parent into it is the holder's.
      const ownLink = () => {
        if (from !== undefined && from === to) return from
        return holder && from === undefined && fromRow === holder.parent && containment[side](item) ? holder.link : undefined
      }
      const own = ownLink()
      const id = own ?? `${massFoldPrefix}link:${item.kind}:${from ?? item.from}->${to ?? item.to}`
      // A row still drawn on its own is no alias of the fold.
      if (!untouched.length) {
        folding.hidden.set(row.id, id)
        present(from ?? to ?? '', row.id)
      }
      if (own !== undefined) continue
      const link = merged.get(id) ?? {rows: [], ends: {}}
      if (!link.rows.includes(row.id)) link.rows.push(row.id)
      link.ends[side] = {kind: item.kind, from: from ?? item.from, to: to ?? item.to}
      merged.set(id, link)
    }
  }
  for (const [id, {rows, ends}] of merged) {
    const status = presenceStatus(ends.before !== undefined, ends.after !== undefined, true)
    const items = Object.fromEntries(Object.entries(ends).map(([side, end]) => [side, {id, ...end}]))
    folding.links.push({id, ...items, status, correspondence: 'exact'})
    folding.stands.set(id, rows)
  }
  return kept
}
