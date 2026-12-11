import {diffCardMetrics, pillMetrics, svgStatusWidth, wrapText, type StatusPart} from '@githubnext/projections-renderer-kit'
import {charsIn, spansWidth} from './diff-text.js'
import {dependencyLines} from './flow.js'
import {registrationRowMetrics, resolvedNote} from './constants.js'
import {placeCollection} from './collection.js'
import {
  diLineHeight,
  diMetrics,
  kindBaseline,
  labelBaseline,
  lineRoom,
  monoAdvance,
  sansAdvance,
  textGap,
  type DiDependencyPiece,
  type DiSpan,
} from './geometry.js'
import {lifetimeMark} from './lifetime-mark.js'
import type {DiUnit} from './model.js'

/*
 * The text of a card that lists its registrations (`listsRegistrations`), laid out whole, the same in diff mode and the
 * transition: the service's type on the kind line (wrapping), its key or note at the line's right when it fits there,
 * the consumers that inject every registration as a collection (`placeCollection`), then one row per registration, in
 * order: its implementation's name (wrapping) with its lifetime pill at the line's right when it fits there, else under
 * it, then the resolved row's note and, for a changed row, its status line at the right (`placeRowLines`). Positions are card units from the card's top.
 *
 * A value that differs between the revisions (the service's type, its note, an implementation's name) is laid out for
 * both (`RevisionText`): the transition shows one at a time in the same place, room kept for the longer (`alternate`);
 * diff mode shows Before's struck through above After's (`stacked`), as a one-registration card shows a changed name.
 */

/** How a value that differs between the revisions is laid out: one at a time in one place, or Before's above After's. */
export type Revisions = 'alternate' | 'stacked'

/** A note (a key or a container name) as a card shows it. */
export interface NoteText {
  text: string
  prefix?: string | undefined
  code: boolean
}

/** One row to lay out: a registration in either revision or both (see `RegistrationRow`). */
export interface RegistrationRowInput {
  key: string
  name: string
  /** The name in Before, when it differs. */
  nameBefore?: string | undefined
  /** The lifetime pill's text: the widest it shows (the transition's two labels, or diff mode's old → new). */
  lifetime: readonly DiSpan[]
  /** Whether the row is the resolved one in either revision: room for its note is kept beside the pill or under it. */
  resolved: boolean
  /** The row's status line (the kit's `SvgChangeStatus`), when it changed: at the pill line's right, or under it. */
  status: readonly StatusPart[]
}

export interface RegistrationsTextInput {
  service: string
  /** The service's type in Before, when it differs. */
  serviceBefore?: string | undefined
  note?: NoteText | undefined
  /** The note in Before, when it differs. */
  noteBefore?: NoteText | undefined
  /** Who injects every registration at once in each revision (`collectors`); none when that revision records none. */
  collection?: {before?: string | undefined; after?: string | undefined} | undefined
  rows: readonly RegistrationRowInput[]
  /** How values that differ between the revisions are laid out (see `Revisions`). */
  revisions: Revisions
  /** The links the unit gained and lost, listed under the rows (diff mode's; see `dependencyLines`). */
  dependencies?: readonly {name: string}[] | undefined
  /** The status footer's height under the text: diff mode's always, the transition's in a comparison. */
  footer: number
}

/** A line of text and its baseline, in card units from the card's top. */
export interface TextLine {
  y: number
  text: string
}

/** A value's lines in each revision: `before` only when it differs from After's (see `Revisions`). */
export interface RevisionText<L = TextLine> {
  after: L[]
  before?: L[] | undefined
}

/** A line of a note: its baseline and runs. */
export interface NoteLine {
  y: number
  spans: DiSpan[]
}

/** `text` wrapped at the card's line room in `perChar`'s font, its first baseline at `baseline`. */
function wrapLines(text: string, baseline: number, perChar: number = monoAdvance): TextLine[] {
  return wrapText(text, charsIn(lineRoom, perChar)).map((line, index) => ({text: line, y: baseline + index * diLineHeight}))
}

/**
 * A value's lines in both revisions from `baseline`, and the last baseline they reach: alternating, both start there
 * and the longer decides the end; stacked, Before's come first and After's follow on the next line.
 */
function bothRevisions(
  after: string,
  before: string | undefined,
  baseline: number,
  revisions: Revisions,
  perChar: number = monoAdvance,
): RevisionText & {end: number} {
  if (before === undefined || before === after) {
    const lines = wrapLines(after, baseline, perChar)
    return {after: lines, end: lines.at(-1)?.y ?? baseline}
  }
  const earlier = wrapLines(before, baseline, perChar)
  const start = revisions === 'stacked' ? (earlier.at(-1)?.y ?? baseline) + diLineHeight : baseline
  const lines = wrapLines(after, start, perChar)
  return {after: lines, before: earlier, end: Math.max(...[...lines, ...earlier].map(line => line.y))}
}

/** A note's text in one string, for wrapping: its prefix in words, then its value. */
const noteString = (note: NoteText | undefined) => (note ? `${note.prefix ?? ''}${note.text}` : undefined)

/** A note's wrapped lines as runs: the prefix stays in words on the first line, the value in its own font. */
function noteLines(note: NoteText, lines: readonly TextLine[]): NoteLine[] {
  return lines.map((line, index) => {
    const prefix = index === 0 && note.prefix && line.text.startsWith(note.prefix) ? note.prefix : ''
    return {
      y: line.y,
      spans: [...(prefix ? [{text: prefix, code: false}] : []), {text: line.text.slice(prefix.length), code: note.code}],
    }
  })
}

/** A row, laid out. */
export interface RegistrationRowText {
  key: string
  /** The name's lines and their baselines, in each revision. */
  names: RevisionText
  /** Whether a name is drawn on more than one line. */
  wrap: boolean
  /** The pill's baseline: the name's last line, the pill at its right (`inline`), or a line of its own under the name. */
  pill: number
  /** Whether the pill shares the name's last line, at the line's right, as a one-registration card's lifetime pill does. */
  inline: boolean
  /** Where the resolved note goes: beside the pill (on its line), or on a line of its own at this baseline. */
  note: {beside: boolean; y: number}
  /** Where the status line goes, ending at the card's right inset: on the pill line, or on a line of its own. */
  status: {y: number}
  /** The row's band, for its tint and hit area, from its top to its bottom. */
  top: number
  bottom: number
  /** The room the row takes in the card: from its top to the next row's (the last row's band may reach further). */
  extent: number
  /** A rule above the row, between it and the row before; none above the first. */
  rule?: number | undefined
  /** The lifetime mark's span, from the name's cap height to the pill line's baseline. */
  mark: {top: number; bottom: number}
}

export interface RegistrationsText {
  /** The card's height: its text, then its footer. At least a one-registration card's. */
  height: number
  /** The kind line's lines (the service type, wrapped), in each revision. */
  kind: RevisionText
  /** The key or note: at the last kind line's right (`beside`), or on lines of its own under it, in each revision. */
  note?: {beside: boolean; lines: RevisionText<NoteLine>} | undefined
  /** The collection line's lines under the kind lines and note (see `placeCollection`), in each revision. */
  collection?: RevisionText | undefined
  /** Where the service's part (the kind lines) ends and the rows begin. */
  split: number
  rows: RegistrationRowText[]
  /** The lines listing the links the unit gained and lost: each line's baseline and pieces. */
  dependencies: {y: number; pieces: DiDependencyPiece[]}[]
}

/**
 * What fits on a row's pill line, after its pill (`pill` wide): the status line at the right when the two fit with a
 * gap between them, and the resolved note after the pill when it fits before the status (or the line's end). What
 * doesn't fit takes a line of its own under it, the note first.
 */
export function rowLine(pill: number, note: number, status: number): {noteBeside: boolean; statusBeside: boolean} {
  const {noteGap, statusGap} = registrationRowMetrics
  const statusBeside = !status || pill + statusGap + status <= lineRoom
  const statusRoom = statusBeside && status ? statusGap + status : 0
  return {noteBeside: !note || pill + noteGap + note + statusRoom <= lineRoom, statusBeside}
}

/**
 * Where a row's pill, resolved note and status line go, under its name (`named`): the pill on the name's last line, at
 * its right, when every revision's last line there leaves room for it, so a row with nothing more to say takes one line;
 * the note and the status then share a line of their own under the name when they fit together, the note first. When
 * the pill doesn't fit there it takes the line under the name, with the note and status beside it as they fit
 * (`rowLine`).
 */
function placeRowLines(
  named: RevisionText & {end: number},
  row: RegistrationRowInput,
): {inline: boolean; pill: number; noteBeside: boolean; noteLine: number; statusLine: number} {
  const pillWidth = spansWidth(row.lifetime) + 2 * pillMetrics.padding
  const noteWidth = row.resolved ? resolvedNote.length * sansAdvance : 0
  const statusWidth = row.status.length ? svgStatusWidth(row.status) : 0
  const lasts = [...named.after, ...(named.before ?? [])].filter(line => line.y === named.end)
  const inline =
    named.after.at(-1)?.y === named.end &&
    lasts.every(line => spansWidth([{text: line.text, code: true}]) + textGap + pillWidth - pillMetrics.padding <= lineRoom)
  if (inline) {
    const noteLine = named.end + diLineHeight
    const shared = !noteWidth || noteWidth + registrationRowMetrics.statusGap + statusWidth <= lineRoom
    const statusLine = shared ? noteLine : noteLine + diLineHeight
    return {inline, pill: named.end, noteBeside: false, noteLine, statusLine}
  }
  const pill = named.end + registrationRowMetrics.pillLine
  const placed = rowLine(pillWidth, noteWidth, statusWidth)
  const noteLine = placed.noteBeside ? pill : pill + diLineHeight
  const statusLine = placed.statusBeside ? pill : Math.max(pill, noteLine) + diLineHeight
  return {inline, pill, noteBeside: placed.noteBeside, noteLine, statusLine}
}

/** A row's lifetime mark from `top` to `bottom`, grown about its centre to `markMinimum` when it is shorter. */
function markOf(top: number, bottom: number): {top: number; bottom: number} {
  const grow = Math.max(0, registrationRowMetrics.markMinimum - (bottom - top)) / 2
  return {top: top - grow, bottom: bottom + grow}
}

/** Lays out a card's registration rows under its service type (see the module comment). */
export function registrationsText(input: RegistrationsTextInput): RegistrationsText {
  const {step, rule, bandPad} = registrationRowMetrics
  const kinds = bothRevisions(input.service, input.serviceBefore, kindBaseline, input.revisions)
  const kind: RevisionText = kinds.before ? {after: kinds.after, before: kinds.before} : {after: kinds.after}
  let y = kinds.end
  const {note, end: noteEnd} = placeNote(input, kind, y)
  const {collection, end: collectionEnd} = placeCollection(input, noteEnd)
  y = collectionEnd
  // The first name sits where a one-registration card's implementation does, below the kind line.
  let baseline = y + (labelBaseline - kindBaseline)
  const split = baseline - lifetimeMark.capHeight - bandPad
  let previous = split
  const rows = input.rows.map((row, index): RegistrationRowText => {
    const named = bothRevisions(row.name, row.nameBefore, baseline, input.revisions)
    const first = baseline
    const {inline, pill, noteBeside, noteLine, statusLine} = placeRowLines(named, row)
    const last = Math.max(pill, row.resolved ? noteLine : pill, row.status.length ? statusLine : pill)
    // Each row's band meets the one before at the rule between them.
    const top = index === 0 ? split : previous
    previous = last + rule
    baseline = last + step
    return {
      key: row.key,
      names: named.before ? {after: named.after, before: named.before} : {after: named.after},
      wrap: named.after.length > 1 || (named.before?.length ?? 0) > 1,
      pill,
      inline,
      note: {beside: noteBeside, y: noteLine},
      status: {y: statusLine},
      top,
      bottom: previous,
      extent: previous - top,
      rule: index === 0 ? undefined : top,
      mark: markOf(first - lifetimeMark.capHeight, pill),
    }
  })
  let end = rows.length ? Math.max(...rows.map(row => row.bottom)) - rule : y
  const dependencies = dependencyLines(input.dependencies ?? []).map((pieces, index) => ({
    y: (end += diLineHeight + (index === 0 ? diffCardMetrics.fieldsGap : 0)),
    pieces,
  }))
  const height = Math.max(diMetrics.height, end + diffCardMetrics.bottom + input.footer)
  // The last row's band reaches the footer, unless the links the unit gained and lost are listed under it.
  const lastRow = rows.at(-1)
  if (lastRow && !dependencies.length) lastRow.bottom = height - input.footer
  return {height, kind, note, ...(collection ? {collection} : {}), split, rows, dependencies}
}

/**
 * The key or note under the kind lines (ending at `y`, their last baseline): beside the last kind line when it is the
 * same in both revisions and fits beside each revision's last line; otherwise on lines of its own under them, each
 * revision's (see `Revisions`). Returns where the note ends.
 */
function placeNote(
  input: Pick<RegistrationsTextInput, 'note' | 'noteBefore' | 'revisions'>,
  kind: RevisionText,
  y: number,
): {note?: RegistrationsText['note']; end: number} {
  const {note: after, noteBefore: before, revisions} = input
  const shown = after ?? before
  if (!shown) return {end: y}
  const differs = noteString(before) !== undefined && noteString(before) !== noteString(after)
  const lasts = [kind.after, kind.before ?? kind.after].map(lines => lines.at(-1)?.text ?? '')
  const spans = noteLines(shown, [{y, text: noteString(shown) ?? ''}])[0]?.spans ?? []
  const fits = lasts.every(text => spansWidth([{text, code: true}]) + textGap + spansWidth(spans) <= lineRoom)
  if (!differs && kind.after.length === (kind.before ?? kind.after).length && fits) {
    return {note: {beside: true, lines: {after: [{y, spans}]}}, end: y}
  }
  const perChar = shown.code ? monoAdvance : sansAdvance
  const both = bothRevisions(noteString(after) ?? '', differs ? noteString(before) : undefined, y + diLineHeight, revisions, perChar)
  const lines: RevisionText<NoteLine> = {after: after ? noteLines(after, both.after) : []}
  if (before && both.before) lines.before = noteLines(before, both.before)
  return {note: {beside: false, lines}, end: both.end}
}

/** What a listing card shows at its kind line's right: its key, or else its note (a container name or module). */
export function listingNote(unit: DiUnit): {text: string; prefix?: string; code: boolean} | undefined {
  if (unit.key) return {prefix: 'key ', text: unit.key, code: true}
  return unit.note ? {text: unit.note, code: true} : undefined
}
