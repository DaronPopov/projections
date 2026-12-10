// How much taller cards grow for what they hold beyond a kind line and a one-line label.
import type {Entity} from '@githubnext/projections-schemas'
import type {EntityChange} from '@githubnext/projections-renderer-sdk/presentation'
import {cardLabelLines, cardTextMetrics, labelRoom, titleLines} from '../../card-text.js'
import type {GraphCanvasProps} from './props.js'

/**
 * How much taller each card grows for its label's wrapped lines (see `GraphCanvasProps.labelLines`, `titleLines` by
 * default), so the layout places every card at its height and none overlaps another: a line for each
 * beyond the first that either revision needs, so a card never resizes while scrubbing. A file card's path stays on
 * one line. `reserve` is the room a row's card keeps free at its right (an expander's).
 */
export function labelGrowth(
  rows: readonly EntityChange<Entity>[],
  props: Pick<GraphCanvasProps, 'labelLines' | 'prose'>,
  widths: ReadonlyMap<string, number>,
  textScale: number,
  reserve: (row: EntityChange<Entity>) => number,
): Map<string, number> | undefined {
  const max = props.labelLines ?? titleLines
  if (max <= 1) return undefined
  const growth = new Map<string, number>()
  for (const row of rows) {
    const sides = [row.before, row.after].filter((side): side is Entity => side !== undefined && side.kind !== 'file')
    const lines = Math.max(
      1,
      ...sides.map(side => {
        const room = labelRoom(widths.get(row.id) ?? 0, props.prose?.(side) ?? false, textScale, reserve(row))
        return cardLabelLines(side.label, room, max).length
      }),
    )
    if (lines > 1) growth.set(row.id, (lines - 1) * cardTextMetrics.labelLine)
  }
  return growth
}

/** Each card's growth from its badge rows, its label's wrapped lines and its subtitle, added up; undefined when none grows. */
export function totalGrowth(...parts: (ReadonlyMap<string, number> | undefined)[]): Map<string, number> | undefined {
  const present = parts.filter(part => part !== undefined)
  if (!present.length) return undefined
  const total = new Map<string, number>()
  for (const part of present) for (const [id, height] of part) total.set(id, (total.get(id) ?? 0) + height)
  return total
}
