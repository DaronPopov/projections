// A label drawn run by run, each in the font its format declares (`labelRuns`): what a comparison row shows, how wide
// the runs are and how they wrap and are cut short on a card. Nothing here reads a label's words to choose a font.
import {labelRuns, normalizedRuns, type LabelRun, type LabelSource} from '@githubnext/projections-renderer-sdk/presentation'
import type {Entity} from '@githubnext/projections-schemas'
import type {ComparisonModel} from './model.js'
import {cardTextMetrics} from './constants.js'

export type {LabelRun} from '@githubnext/projections-renderer-sdk/presentation'

/** Which end of a label gives way when it doesn't fit: its `end` (a name, read from its start) or its `start` (a path). */
export type LabelCut = 'start' | 'end'

const ellipsis = '…'

/** The card text style a run of `format` is drawn in: code in monospace, text in the semibold sans of a label. */
export const runStyle = (format: LabelRun['format']): 'mono' | 'label' => (format === 'code' ? 'mono' : 'label')

/** The advance of one character of a run of `format` on a card, at `textScale` times the default size. */
export function runAdvance(format: LabelRun['format'], textScale = 1): number {
  return (format === 'code' ? cardTextMetrics.monoAdvance : cardTextMetrics.labelAdvance) * textScale
}

/** How wide `runs` are on a card, each in its own font, in card units. */
export function labelRunsWidth(runs: readonly LabelRun[], textScale = 1): number {
  return runs.reduce((width, run) => width + run.text.length * runAdvance(run.format, textScale), 0)
}

/**
 * The comparison row label rule. A card is one row of both revisions, so its label keeps one font per run across them:
 * each revision's runs as declared when both revisions' runs have the same formats in the same order (a rename within
 * a task name in words stays in words, `GET /users` to `GET /orders` keeps its two fonts); otherwise both are drawn as
 * code, so a crossfade or a diff card's two names never switch font mid-animation. A row with one revision, or an
 * entity the model has no row for, has its own runs.
 */
export function rowLabelRuns(model: Pick<ComparisonModel, 'entities' | 'entityRow' | 'before' | 'after'>): (entity: Entity) => LabelRun[] {
  const rows = new Map(model.entities.map(row => [row.id, row]))
  const agree = new Map(
    model.entities.map(row => {
      if (!row.before || !row.after) return [row.id, true] as const
      const formats = [labelRuns(row.before, model.before), labelRuns(row.after, model.after)].map(runs =>
        runs.map(run => run.format).join(' '),
      )
      return [row.id, formats[0] === formats[1]] as const
    }),
  )
  return entity => {
    const id = model.entityRow.after.get(entity.id) ?? model.entityRow.before.get(entity.id) ?? entity.id
    const row = rows.get(id)
    const source: LabelSource = row?.after === entity || !row ? model.after : model.before
    const runs = labelRuns(entity, source)
    if (!row || agree.get(id) === true) return runs
    return normalizedRuns([{text: entity.label, format: 'code'}])
  }
}

/**
 * `runs` cut to fit `room` card units on one line, from the `end` (keeping the start) or the `start` (keeping the
 * end), with an ellipsis in the font of the run it cuts into. Runs that fit come back whole.
 */
export function cutRuns(runs: readonly LabelRun[], room: number, textScale = 1, cut: LabelCut = 'end'): LabelRun[] {
  if (labelRunsWidth(runs, textScale) <= room) return normalizedRuns(runs)
  const ordered = cut === 'end' ? runs : runs.toReversed()
  const kept: LabelRun[] = []
  let width = 0
  for (const run of ordered) {
    const advance = runAdvance(run.format, textScale)
    // As many characters as fit with room left for the ellipsis, counted as the card's other text is (`cutText`).
    const take = Math.max(0, Math.min(run.text.length, Math.floor((room - width) / advance) - 1))
    if (take < run.text.length) {
      // The ellipsis takes the place of the characters it cuts, in that run's font; the label keeps at least one.
      const least = kept.length ? 0 : 1
      const count = Math.max(least, take)
      const piece = cut === 'end' ? run.text.slice(0, count) : run.text.slice(run.text.length - count)
      kept.push({text: cut === 'end' ? `${piece}${ellipsis}` : `${ellipsis}${piece}`, format: run.format})
      break
    }
    kept.push({text: run.text, format: run.format})
    width += run.text.length * advance
  }
  return normalizedRuns(cut === 'end' ? kept : kept.toReversed())
}

/** What decides a card label's runs: the renderer's prose cards, and each entity's runs (see `GraphCanvasProps`). */
export interface CardLabelText {
  /** Whether a card's label is the renderer's own words (a summary card), drawn as text whole. */
  prose?: ((entity: Entity) => boolean) | undefined
  /** Each other card's label as runs; absent, the label is code whole. */
  labelRuns?: ((entity: Entity) => readonly LabelRun[]) | undefined
}

/**
 * The card label runs rule: a card the renderer marks as prose (`prose`, its own summary card) is text whole; any
 * other has the runs the renderer gives (`labelRuns`, by default as the extraction declares them, `rowLabelRuns`), or
 * is code whole.
 */
export function cardLabelRuns(text: CardLabelText): (entity: Entity) => readonly LabelRun[] {
  return entity => {
    if (text.prose?.(entity) === true) return normalizedRuns([{text: entity.label, format: 'text'}])
    return text.labelRuns?.(entity) ?? normalizedRuns([{text: entity.label, format: 'code'}])
  }
}
