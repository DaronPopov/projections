// A graph card's text in diff mode, laid out whole (see `DiffCardText`).

import {cardLabelWidth, cardLabelWrapRoom, cardTextWidth, cardWidthRange, contextLength} from '../card-text.js'
import {cardIconRoom} from '../card-icons.js'
import {svgStatusWidth} from '../svg-status.js'
import {cardFooterHeight, cardHeight} from '../layout.js'
import {nextLine, wrapIn, writeDetail, writeFields, writeKindLine, type CardLines, type KindLine} from './lines.js'
import {fieldValueLength} from './field-presence.js'
import {diffCardMetrics, type DiffCardInput, type DiffCardText} from './metrics.js'
import type {FieldLine} from '../diff/lines.js'
import {markOf, shownFields} from './of.js'
import {summarySpans} from './summary.js'
import {transitionText} from './transition.js'

interface Label {
  text: string
  tone?: 'was' | 'now'
}

/** The kind line of a card that isn't a file's: the kind, its note and its detail per revision. */
function kindLine(input: DiffCardInput): KindLine {
  const entity = (input.after ?? input.before)!
  const note = [input.kind?.note, entity.confidence === 'inferred' ? 'Inferred' : undefined].filter(Boolean).join(' · ')
  const details = [input.before, input.after].map(side => (side ? input.detail?.(side) : undefined))
  // A detail one revision of the item has and the other doesn't (a version dropped or pinned again) changed too.
  const changed = Boolean(input.before && input.after) && details[0] !== details[1]
  return {
    kind: input.kind?.text ?? entity.kind,
    identifier: input.kind?.identifier ?? false,
    note,
    noteText: note ? ` · ${note}` : '',
    context: contextLength(input.kind),
    detail:
      changed && details[0] !== undefined && details[1] !== undefined ? transitionText(details[0], details[1]) : (details[1] ?? details[0]),
    details,
    changed,
    indent: input.icon ? cardIconRoom : 0,
  }
}

/** A summary line's width: the field it names in code, then its words in sans (see `summarySpans`); none for another line. */
const summaryLength = (field: FieldLine, mono: number, prose: number): number | undefined =>
  field.summary ? summarySpans(field).reduce((sum, span) => sum + span.text.length * (span.font === 'code' ? mono : prose), 0) : undefined

/**
 * The width a card's text needs on one line, its inset included: the kind line (with its note and detail), the
 * labels (with `labelLines`, a long one's widest wrapped line on lines of `room` characters, see `labelRoomOn`), the
 * field changes and the status, whichever is widest.
 */
function naturalWidth(input: DiffCardInput, kind: KindLine | undefined, labels: readonly Label[], left: number, room: number): number {
  const m = diffCardMetrics
  const scale = input.textScale ?? 1
  const mono = m.charWidth * scale,
    prose = m.proseCharWidth * scale
  const kindRow = kind
    ? kind.indent +
      kind.kind.length * (kind.identifier ? mono : prose) +
      kind.noteText.length * prose +
      (kind.detail !== undefined ? 8 + kind.detail.length * mono : 0) +
      (input.reserve ?? 0)
    : 0
  const style = input.prose ? 'label' : 'mono'
  // A long label that wraps onto at most `labelLines` lines on the widest card (the card label width rule).
  const labelRow = Math.max(...labels.map(label => cardLabelWidth(label.text, style, room, input.labelLines, scale)))
  const fieldRow = Math.max(
    0,
    ...shownFields(input.fields ?? [], m.fieldLineLimit)
      .flatMap(entry => ('field' in entry ? [entry.field] : []))
      .flatMap(field => [
        summaryLength(field, mono, prose) ?? field.key.length * (field.prose ? prose : mono),
        field.members
          ? (2 + Math.max(0, ...[...field.members.added, ...field.members.removed].map(member => member.length))) * mono
          : fieldValueLength(field) * mono,
      ]),
  )
  return (
    Math.max(left + Math.max(kindRow, labelRow, fieldRow), m.textLeft + svgStatusWidth(input.status ?? [], undefined, scale)) + m.textInset
  )
}

/**
 * The characters a line of a diff card's label holds on a card `cardWidth` units wide, counted in the label's own style
 * (semibold sans for a prose label, code otherwise), as `cardLabelWidth` sizes it.
 */
function labelRoomOn(input: DiffCardInput, cardWidth: number, left: number): number {
  return Math.floor(
    (cardWidth - diffCardMetrics.textInset - left) / cardTextWidth('x', input.prose ? 'label' : 'mono', input.textScale ?? 1),
  )
}

/** Lays out a diff card's text (see `DiffCardText`). Deterministic: the same entities always give the same lines. */
export function diffCardText(input: DiffCardInput): DiffCardText {
  const m = diffCardMetrics
  const scale = input.textScale ?? 1
  const entity = (input.after ?? input.before)!
  const file = entity.kind === 'file'
  const left = file ? m.fileTextLeft : m.textLeft
  const kind = file ? undefined : kindLine(input)
  const labels: Label[] =
    input.before && input.after && input.before.label !== input.after.label
      ? [
          {text: input.before.label, tone: 'was'},
          {text: input.after.label, tone: 'now'},
        ]
      : [{text: entity.label}]
  // An icon and an expander take room of their own: the widest card is that much wider, so its text keeps the room
  // it had.
  const widest = cardWidthRange.max + Math.ceil(kind?.indent ?? 0) + (input.reserve ?? 0)
  // As wide as its longest line needs unwrapped, within the card range (and its expander's room past it); its text
  // then wraps to that width.
  const labelRoom = labelRoomOn(input, widest, left)
  const natural = naturalWidth(input, kind, labels, left, labelRoom)
  const cardWidth = input.width ?? Math.min(widest, Math.max(cardWidthRange.min, Math.ceil(natural / 4) * 4))
  const width = cardWidth - m.textInset - left
  const mono = m.charWidth * scale
  const card: CardLines = {
    lines: [],
    y: m.firstBaseline - m.line,
    left,
    width,
    room: Math.floor(width / mono),
    reserve: input.reserve ?? 0,
    cardWidth,
    mono,
    prose: m.proseCharWidth * scale,
    cut: [],
  }
  // A relationship's change the card's detail already shows (a dependency's resolved version, `1.8.1 → 1.9.1`) isn't
  // repeated: the detail is marked as showing it too.
  const repeats = (field: FieldLine) =>
    field.of !== undefined && kind?.changed === true && field.before === kind.details[0] && field.after === kind.details[1]
  const fields = (input.fields ?? []).filter(field => !repeats(field))
  // The detail then shows the card's own change and the relationships': it names them all.
  const repeated = (input.fields ?? []).filter(repeats).flatMap(field => field.of ?? [])
  const detailOf = repeated.length ? [entity.id, ...repeated] : []
  if (kind) {
    const start = card.lines.length
    writeKindLine(card, kind)
    markOf(
      card.lines.slice(start).filter(line => line.className === 'node-detail'),
      detailOf,
    )
  }
  labels.forEach((label, index) => {
    // Its line breaks depend on the label alone (the card label wrap rule), not on the width the graph's cards share.
    const parts = wrapIn(card, label.text, cardLabelWrapRoom(label.text, labelRoom, labelRoomOn(input, cardWidth, left), input.labelLines))
    parts.forEach((part, line) => {
      card.lines.push({
        ...(parts.length > 1 ? {wrap: `label-${index}`} : {}),
        x: left,
        y: nextLine(card, !file && index === 0 && line === 0 ? m.labelGap : 0),
        className: `node-label${file ? ' file-path' : ''}`,
        identifier: !input.prose,
        spans: [{text: part, ...(label.tone ? {tone: label.tone} : {})}],
      })
    })
  })
  // A file has no kind line: its detail (a size, a version) takes a line of its own under its path.
  const fileDetail = file ? kindLine(input) : undefined
  if (fileDetail?.detail !== undefined) writeDetail(card, fileDetail, false)
  writeFields(card, fields)
  return {
    lines: card.lines,
    width: cardWidth,
    height: Math.max(cardHeight(entity.kind), card.y + m.bottom + cardFooterHeight),
    cut: card.cut,
  }
}
