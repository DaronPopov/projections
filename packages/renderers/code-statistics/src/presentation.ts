import type {CSSProperties, KeyboardEvent} from 'react'
import {changeMark, describeChange, type EmphasisOf, isChanged, isDrawn} from '@githubnext/projections-renderer-kit'
import {signed} from './timeline.js'
import type {Series} from './series.js'
import type {SelectControlProps} from '@githubnext/projections-renderer-kit/react'

/** Each line kind's noun, singular and plural, for a row's note. */
const lineNouns = {
  code: ['line of code', 'lines of code'],
  comment: ['comment line', 'comment lines'],
  blank: ['blank line', 'blank lines'],
} as const

/** No status: composition rows and unchanged languages still reserve the status cell. */
export const unchanged = {status: 'unchanged'} as const

export interface PresentationOptions {
  diff: boolean
  /** What the rows are, for the charts' labels: `language`, `line kind`, or a generic measurement's kind. */
  grouping: string
  noun: string
  highlighting: number
  emphasis: EmphasisOf
  selectedId: string | null
  onSelect: (id: string | null) => void
  number: (value: number) => string
  /** A count as short as it can be told (`40K`, `1.2M`), for a donut's hole too small for the whole of it. */
  compact: (value: number) => string
}

/** How every chart counts, words, marks and emphasizes a row. */
export function rowPresentation({
  diff,
  grouping,
  noun,
  highlighting,
  emphasis,
  selectedId,
  onSelect,
  number,
  compact,
}: PresentationOptions) {
  const count = (value: number) => number(Math.round(value))
  const value = (item: Series) => item.value
  const signedDelta = (delta: number) => (delta ? `, ${signed(delta, number)}` : '')
  // Each language's decoration follows its own step; the composition's parts follow the host's highlighting.
  const emphasisOf = (item: Series) =>
    item.after - item.before === 0
      ? 0
      : (item.entity ? emphasis({status: item.status, renamed: Boolean(item.renamed)}, item.id) : highlighting) * item.emphasis
  /** A language's status while its own step is emphasized. */
  const statusEmphasis = (item: Series) => (item.entity ? emphasis({status: item.status, renamed: Boolean(item.renamed)}, item.id) : 0)
  /**
   * Diff mode's word on a modified row whose count didn't change: how its other line kinds changed (`+2 comment
   * lines`), or that only its contents did, so "Modified" beside an unchanged count still says what changed.
   */
  const note = (item: Series) => {
    if (!diff || !item.sameCount) return undefined
    const parts = item.sameCount.map(({key, delta}) => `${signed(delta, number)} ${lineNouns[key][Math.abs(delta) === 1 ? 0 : 1]}`)
    if (parts.length) return parts.join(', ')
    return grouping === 'language' ? 'edited, same line counts' : 'changed, same count'
  }
  /**
   * Diff mode's note as old and new values, as the row draws it: each other line kind that changed (`comment lines 10 →
   * 12`), or the row's size when only its contents did (`bytes 812 → 840`).
   */
  const noteChanges = (item: Series): {noun: string; before: string; after: string}[] | undefined => {
    if (!diff || !item.sameCount) return undefined
    const lines = item.sameCount.map(({key, before, after}) => ({noun: lineNouns[key][1], before: count(before), after: count(after)}))
    if (lines.length) return lines
    return item.bytes ? [{noun: 'bytes', before: count(item.bytes.before), after: count(item.bytes.after)}] : undefined
  }
  /** A row's status in words while emphasized, then its note, which the row shows whatever the highlighting. */
  const described = (item: Series) => {
    const status = item.entity && isChanged(item) && isDrawn(statusEmphasis(item)) ? `, ${describeChange(item)}` : ''
    // As the row draws it: each value that changed, old and new, else the note in words.
    const valued = noteChanges(item)
      ?.map(change => `${change.noun} ${change.before} to ${change.after}`)
      .join(', ')
    const said = valued ?? note(item)
    return `${status}${said ? `, ${said}` : ''}`
  }
  /** How strongly diff mode marks a row's change: its own emphasis for a language, the host's highlighting for a line kind. */
  const regionEmphasis = (item: Series) => {
    if (item.change === 'unchanged') return 0
    return item.entity ? statusEmphasis(item) : highlighting
  }
  /** Diff mode's marking of a row (fill and same-hue edge, as strong as its emphasis); nothing outside diff mode. */
  const region = (item: Series) =>
    diff && item.change !== 'unchanged' ? {...changeMark(item.change), style: {'--emphasis': regionEmphasis(item)} as CSSProperties} : {}
  // Diff mode states a line kind's change in words too; elsewhere only languages carry a status.
  const rowStatus = (item: Series) => {
    if (item.entity) return item
    return diff && item.change !== 'unchanged' ? {status: item.status} : unchanged
  }
  const rowStatusEmphasis = (item: Series) => {
    if (item.entity) return statusEmphasis(item)
    return diff ? regionEmphasis(item) : 0
  }
  /** A row's accessible counts: the After count, what it was, and the signed change; a removed row only what it was. */
  const counted = (item: Series) => {
    const delta = item.after - item.before
    if (!diff) return `${count(value(item))} ${noun}${signedDelta(delta)}`
    if (item.change === 'removed') return `was ${count(item.before)} ${noun}${signedDelta(delta)}`
    return `${count(item.after)} ${noun}${item.before && delta ? `, was ${count(item.before)}` : ''}${signedDelta(delta)}`
  }
  const labelText = (item: Series) => (item.previousLabel ? `${item.label}, was ${item.previousLabel}` : item.label)
  return {
    diff,
    noun,
    /** What the rows are grouped by, for the charts' labels. */
    grouping,
    selectedId,
    onSelect,
    number,
    count,
    compact: (amount: number) => compact(Math.round(amount)),
    value,
    signedDelta,
    note,
    noteChanges,
    emphasisOf,
    statusEmphasis,
    described,
    region,
    rowStatus,
    rowStatusEmphasis,
    counted,
    labelText,
  }
}

export type RowPresentation = ReturnType<typeof rowPresentation>

/** A slice's semantics: a toggle button when it addresses an entity, otherwise an image. */
export function sliceSemantics(
  item: Series,
  {selectedId, onSelect}: Pick<RowPresentation, 'selectedId' | 'onSelect'>,
  selectControl: (selected: boolean) => SelectControlProps,
) {
  if (!item.entity) return {role: 'img'}
  return {
    role: 'button',
    tabIndex: 0,
    onClick: () => onSelect(item.id),
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        onSelect(item.id)
      }
    },
    ...selectControl(selectedId === item.id),
  }
}

export interface Arc {
  start: number
  end: number
}

/**
 * Slices of one ring, in series order: a ring of `amount`s that add up to a whole turn. A slice is at least `minimum`
 * radians, the rest sharing what remains in proportion, so a one-line language still shows its color (and its change's
 * edge) beside one of thousands; the counts beside the ring stay exact.
 */
export function ring(shown: readonly Series[], amountOf: (item: Series) => number, sum: number, minimum = 0): Map<string, Arc> {
  const counted = shown.filter(item => amountOf(item) > 0)
  const amounts = (items: readonly Series[]) => items.reduce((total, item) => total + amountOf(item), 0)
  // The part of the turn the shown rows take: all of it unless rows past the limit count too.
  const span = sum > 0 ? (amounts(counted) / sum) * Math.PI * 2 : 0
  const floor = Math.min(minimum, counted.length ? span / counted.length : 0)
  // Raise the smallest slices to the floor until the rest, scaled into the room left, all clear it.
  const raised = new Set<Series>()
  const room = () => span - raised.size * floor
  for (;;) {
    const rest = amounts(counted.filter(item => !raised.has(item)))
    const under = counted.filter(item => !raised.has(item) && (amountOf(item) / rest) * room() < floor)
    if (!under.length) break
    for (const item of under) raised.add(item)
  }
  const rest = amounts(counted.filter(item => !raised.has(item)))
  let offset = -Math.PI / 2
  return new Map(
    counted.map(item => {
      const start = offset
      offset += raised.has(item) ? floor : (amountOf(item) / rest) * room()
      return [item.id, {start, end: offset}] as const
    }),
  )
}
