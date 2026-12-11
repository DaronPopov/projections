// How a diff card lays out a field's change by the field presence rule (`fieldStatus`): a field both revisions have as
// its old value, an arrow and its new value; a field only one has as that one value alone.

import {fieldLineValues, type FieldLine} from '../diff/lines.js'
import {wrapCut, wrapText} from '../wrap.js'
import {diffCardMetrics} from './metrics.js'
import {transitionText} from './transition.js'

/** The tone a field only one revision has is drawn in: new where it was added, struck where it was removed. */
export const presenceTone = {added: 'now', removed: 'was'} as const

/**
 * Characters a field's change takes on one line: its transition, `old → new` (see `transitionOnOneLine`), or the one
 * value a field only one revision has.
 */
export function fieldValueLength(field: Pick<FieldLine, 'before' | 'after'>): number {
  const values = fieldLineValues(field)
  if (values.status === 'modified') return transitionText(values.before, values.after).length
  return values.value.length
}

/**
 * A field only one revision has, as the lines a card draws its one value on: wrapped at `room` characters onto at most
 * `valueLineLimit` lines, the last ending in `…` when it is cut. `cut` says whether it was, so the card's tooltip has the
 * value whole.
 */
export function presenceLines(value: string, room: number): {parts: string[]; cut: boolean} {
  const limit = diffCardMetrics.valueLineLimit
  const lines = wrapText(value, room)
  if (lines.length <= limit) return {parts: lines, cut: wrapCut(value, lines)}
  const kept = lines.slice(0, limit)
  kept[limit - 1] = `${kept[limit - 1]?.slice(0, -1) ?? ''}…`
  return {parts: kept, cut: true}
}

/** The sign before a listed member: plus for one the change added, a minus sign for one it removed. */
export const memberSign = (tone: string | undefined) => (tone === 'now' ? '+ ' : '− ')
