// What each side of a comparison shows: a pane its own revision, the diff both. The kit's one side-selection rule, for
// its own components and every renderer. A drawing policy, so it lives in the kit; the SDK can't import it.
import type {PresenceStatus} from './presence.js'

/** What a renderer draws: one revision's pane (`'before'` or `'after'`), or the diff of both. */
export type ComparisonSide = 'before' | 'after' | 'diff'

/** An item's two revisions, either of which may be missing. */
export interface Revisions<T> {
  /** The item in the earlier revision, if it is there. */
  before?: T | undefined
  /** The item in the later revision, if it is there. */
  after?: T | undefined
}

/** The revision a side shows: a pane its own (perhaps none); the diff After's, or Before's when After has none. */
export function sideOf<T>(item: Revisions<T>, side: ComparisonSide): T | undefined {
  if (side === 'before') return item.before
  if (side === 'after') return item.after
  return item.after ?? item.before
}

/** Whether a side draws an item: the diff draws every one, a pane only those its revision has. */
export function onSide(item: Revisions<unknown>, side: ComparisonSide): boolean {
  if (side === 'diff') return true
  return item[side] !== undefined
}

/** Whether a side draws an item of this status: Before draws all but additions, After all but removals, the diff all. */
export function statusOnSide(status: PresenceStatus, side: ComparisonSide): boolean {
  if (side === 'before') return status !== 'added'
  if (side === 'after') return status !== 'removed'
  return true
}
