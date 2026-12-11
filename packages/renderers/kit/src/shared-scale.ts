// One scale and one order for a quantitative renderer's items across both revisions, so a held pane draws a value at
// the size, and in the place, the diff and the other pane draw it.
import {compareIds} from '@githubnext/projections-renderer-sdk/order'

/** A comparison row as `sharedScale` and `sharedOrder` read it: its revisions' items. */
export interface ScaledRow<T> {
  /** The item in Before, if it has one. */
  before?: T | undefined
  /** The item in After, if it has one. */
  after?: T | undefined
}

/** A scale over both revisions (`sharedScale`). */
export interface SharedScale {
  /** The largest value either revision has; 0 when none is positive. */
  max: number
  /** A value as a fraction of `max`, 0 to 1 (0 when `max` is 0): a bar's length, a circle's area. */
  scale: (value: number) => number
}

/**
 * One scale for both revisions: `max` is the largest value `value(item)` gives in either, so a bar has one length in
 * the diff, in either held pane and at every progress. Mark each element sized by it with `scaleAttributes(name)`:
 * the endpoint checks then allow its size to differ from an unchanged comparison of one revision (which scales to
 * that revision alone) by one factor for the whole scale.
 */
export function sharedScale<T>(rows: Iterable<ScaledRow<T>>, value: (item: T) => number | undefined): SharedScale {
  let max = 0
  for (const row of rows) {
    for (const item of [row.before, row.after]) {
      if (item === undefined) continue
      const found = value(item)
      if (found !== undefined && Number.isFinite(found) && found > max) max = found
    }
  }
  return {max, scale: found => (max > 0 ? Math.max(0, Math.min(1, found / max)) : 0)}
}

/** The attribute that marks an element sized by a shared scale (`data-projections-scale`), named per scale. */
export function scaleAttributes(name: string): {'data-projections-scale': string} {
  return {'data-projections-scale': name}
}

/**
 * One order for both revisions: items ranked by the larger of their row's two values (`value(item)`), `descending`
 * (the default) or `ascending`, ties by the row's After ID (Before's for a removed row), so an item keeps its place from Before to After and in either held pane.
 * Sort a revision's items, or the union's, with it. Mark the list it orders with `orderAttributes`: the endpoint
 * checks then accept its items in the union's order rather than one revision's.
 */
export function sharedOrder<T extends {id: string}>(
  rows: Iterable<ScaledRow<T>>,
  value: (item: T) => number | undefined,
  direction: 'ascending' | 'descending' = 'descending',
): (a: T, b: T) => number {
  // Each item's row: its rank, and one tie-break key for both revisions (After's ID, else Before's), so a renamed item
  // keeps its place among ties.
  const placements = new Map<string, {rank: number; key: string}>()
  for (const row of rows) {
    const items = [row.before, row.after].filter((item): item is T => item !== undefined)
    const values = items.map(item => value(item) ?? Number.NEGATIVE_INFINITY)
    const placed = {rank: values.length ? Math.max(...values) : Number.NEGATIVE_INFINITY, key: (row.after ?? row.before)?.id ?? ''}
    for (const item of items) placements.set(item.id, placed)
  }
  const sign = direction === 'descending' ? -1 : 1
  const none = {rank: Number.NEGATIVE_INFINITY, key: ''}
  return (a, b) => {
    const [x, y] = [placements.get(a.id) ?? {...none, key: a.id}, placements.get(b.id) ?? {...none, key: b.id}]
    if (x.rank !== y.rank) {
      if (x.rank === Number.NEGATIVE_INFINITY) return 1
      if (y.rank === Number.NEGATIVE_INFINITY) return -1
      return sign * (x.rank - y.rank)
    }
    return compareIds(x.key, y.key)
  }
}

/** The attribute that marks a list ordered by `sharedOrder` (`data-projections-order`). */
export const orderAttributes = {'data-projections-order': ''} as const

/** The attribute that marks a unit drawn in a form both revisions share (`unionFormMark`). */
export const unionFormAttribute = 'data-projections-union-form'

/**
 * Marks a unit drawn in a form both revisions share, with why: a form laid out over both revisions so it never changes
 * while scrubbing, such as a card with room for rows only the other revision has. At an endpoint it can't look as that
 * revision alone draws it, so the `neutral-endpoints` check reports how it differs as exempt, with `reason`, rather
 * than as change emphasis. Prefer a form one revision alone draws the same; mark only what the transition must share.
 */
export function unionFormMark(reason: string): {'data-projections-union-form': string} {
  return {[unionFormAttribute]: reason}
}
