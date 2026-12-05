import type {FieldLine, ListMembers} from '../diff/lines.js'
import {cutText} from '../card-text.js'
import {wrapText} from '../wrap.js'
import {diffCardMetrics, type DiffCardLine, type DiffCardSpan} from './metrics.js'

/** A diff card's text as it is laid out, line by line: each line's baseline follows the one before. */
export interface CardLines {
  lines: DiffCardLine[]
  /** The last line's baseline. */
  y: number
  /** Where text starts, and the width it may take before the card's inset. */
  left: number
  width: number
  /** How many monospace characters fit in `width`. */
  room: number
  /** Room kept free at the right of the kind line's first line (see `DiffCardInput.reserve`). */
  reserve: number
  cardWidth: number
  /** Character advances at the card's type size: monospace and human text. */
  mono: number
  prose: number
}

/** Starts a line `gap` below the usual line spacing and returns its baseline. */
export function nextLine(card: CardLines, gap = 0): number {
  return (card.y += diffCardMetrics.line + gap)
}

/** A change on one line: the old value struck, an arrow, then the new value. */
const inlineChange = (before: string, after: string): DiffCardSpan[] => [
  {text: before, tone: 'was'},
  {text: ' → ', tone: 'arrow'},
  {text: after, tone: 'now'},
]

/** A change too long for one line: the old value's lines, then the new value's after an arrow. */
function changeLines(before: string, after: string, room: number): DiffCardSpan[][] {
  return [
    ...wrapText(before, room).map(part => [{text: part, tone: 'was' as const}]),
    ...wrapText(`→ ${after}`, room).map((part, index): DiffCardSpan[] =>
      index === 0
        ? [
            {text: '→ ', tone: 'arrow'},
            {text: part.slice(2), tone: 'now'},
          ]
        : [{text: part, tone: 'now'}],
    ),
  ]
}

/** A card's kind line: the kind, a note and a short detail per revision, all optional but the kind. */
export interface KindLine {
  kind: string
  identifier: boolean
  /** The note, and the note as it follows the kind (` · note`), or empty. */
  note: string
  noteText: string
  /** The detail as shown (`was → now` when it changed, or the one revision's that has it), and per revision. */
  detail: string | undefined
  details: (string | undefined)[]
  /** Whether the item's two revisions have different details, one of them possibly none. */
  changed: boolean
  /** Room before the kind's text for the card's icon (see `GraphCanvasProps.icon`); 0 without one. */
  indent: number
}

/** Lays out a card's kind line: a note and an unchanged detail stay on the kind's last line when they fit there. */
export function writeKindLine(card: CardLines, kind: KindLine): void {
  const width = card.width - kind.indent - card.reserve
  const left = card.left + kind.indent
  const kindLines = wrapText(kind.kind, Math.max(1, Math.floor(width / (kind.identifier ? card.mono : card.prose))))
  const last = kindLines.at(-1)!
  const kindWidth = (text: string) => text.length * (kind.identifier ? card.mono : card.prose)
  // The kind line's last line, its note and a gap, then `extra` monospace characters at the right.
  const besideFits = (extra: number) => kindWidth(last) + kind.noteText.length * card.prose + (extra ? 8 + extra * card.mono : 0) <= width
  const detailBeside = kind.detail !== undefined && besideFits(kind.detail.length)
  const noteBeside = detailBeside || besideFits(0)
  kindLines.forEach((part, index) => {
    const final = index === kindLines.length - 1
    const spans: DiffCardSpan[] = [{text: part}]
    if (final && kind.noteText && noteBeside) spans.push({text: kind.noteText, tone: 'note'})
    card.lines.push({x: left, y: nextLine(card), className: 'node-kind', identifier: kind.identifier, spans})
  })
  if (kind.noteText && !noteBeside) {
    card.lines.push({x: left, y: nextLine(card), className: 'node-kind', identifier: false, spans: [{text: kind.note, tone: 'note'}]})
  }
  if (kind.detail !== undefined) writeDetail(card, kind, detailBeside)
}

/** Writes a kind line's detail: beside the kind's last line, or on lines of its own under what is written so far. */
export function writeDetail(card: CardLines, kind: KindLine, beside: boolean): void {
  const detailLine = (spans: DiffCardSpan[], atEnd: boolean) =>
    card.lines.push({
      x: atEnd ? card.cardWidth - diffCardMetrics.textInset - card.reserve : card.left,
      y: atEnd ? card.y : nextLine(card),
      ...(beside ? {anchor: 'end' as const} : {}),
      className: 'node-detail',
      identifier: true,
      spans,
    })
  const [before, after] = kind.details
  // A detail only one revision has is struck where it went away and marked new where it appeared.
  const tone = !kind.changed ? undefined : before === undefined ? 'now' : after === undefined ? 'was' : undefined
  const span = (text: string): DiffCardSpan => (tone ? {text, tone} : {text})
  if (kind.changed && !tone) {
    if (beside) detailLine(inlineChange(before!, after!), true)
    else for (const spans of changeLines(before!, after!, card.room)) detailLine(spans, false)
  } else if (beside) detailLine([span(kind.detail!)], true)
  else for (const part of wrapText(kind.detail!, card.room)) detailLine([span(part)], false)
}

/** Lays out a card's field changes, at most `fieldLineLimit`, then how many more there are. */
export function writeFields(card: CardLines, fields: readonly FieldLine[]): void {
  const m = diffCardMetrics
  fields.slice(0, m.fieldLineLimit).forEach((field, index) => {
    if (field.summary) {
      card.lines.push({
        x: card.left,
        y: nextLine(card, index === 0 ? m.fieldsGap : m.fieldGap),
        className: 'node-field-key',
        identifier: false,
        spans: [{text: field.key, tone: 'note'}],
      })
      return
    }
    wrapText(field.key, field.prose ? Math.floor(card.width / card.prose) : card.room).forEach((part, line) => {
      card.lines.push({
        x: card.left,
        y: nextLine(card, line === 0 ? (index === 0 ? m.fieldsGap : m.fieldGap) : 0),
        className: 'node-field-key',
        identifier: !field.prose,
        spans: [{text: part}],
      })
    })
    writeFieldValue(card, field)
  })
  if (fields.length > m.fieldLineLimit) {
    const more = fields.length - m.fieldLineLimit
    card.lines.push({
      x: card.left,
      y: nextLine(card, m.fieldGap),
      className: 'node-field-key',
      identifier: false,
      spans: [{text: `and ${more} more ${more === 1 ? 'change' : 'changes'}`, tone: 'note'}],
    })
  }
}

/**
 * The part of a long change that differs: each side from a little before its first difference to a little after its
 * last, `…` marking what is left out, and at most `budget` characters. A value that changed throughout keeps its start.
 */
function changedExcerpt(before: string, after: string, budget: number): [string, string] {
  const was = Array.from(before),
    now = Array.from(after)
  const shortest = Math.min(was.length, now.length)
  let start = 0
  while (start < shortest && was[start] === now[start]) start++
  let end = 0
  while (end < shortest - start && was[was.length - 1 - end] === now[now.length - 1 - end]) end++
  const context = Math.min(12, Math.floor(budget / 4))
  const cut = (characters: string[]) => {
    const from = Math.max(0, start - context)
    const to = Math.min(characters.length, characters.length - end + context)
    const lead = from > 0 ? '…' : ''
    const middle = characters.slice(from, to)
    if (lead.length + middle.length + (to < characters.length ? 1 : 0) <= budget) {
      return lead + middle.join('') + (to < characters.length ? '…' : '')
    }
    return `${lead}${middle.slice(0, Math.max(1, budget - lead.length - 1)).join('')}…`
  }
  return [cut(was), cut(now)]
}

/** A field's change on one line where it fits, wrapped otherwise, and only the part that differs when even that is too long. */
function writeFieldValue(card: CardLines, field: FieldLine): void {
  if (field.members) {
    writeMembers(card, field.members)
    return
  }
  const value = (spans: DiffCardSpan[]) =>
    card.lines.push({x: card.left, y: nextLine(card), className: 'node-field-value', identifier: true, spans})
  const limit = diffCardMetrics.valueLineLimit
  let [before, after] = [field.before, field.after]
  if (before.length + after.length + 3 <= card.room) {
    value(inlineChange(before, after))
    return
  }
  let lines = changeLines(before, after, card.room)
  // Each side gets half the lines, less the arrow before the new value; text that wraps early at its separators gets a
  // smaller excerpt until it fits.
  for (let budget = card.room * Math.floor(limit / 2) - 2; lines.length > limit && budget > 4; budget = Math.floor(budget * 0.75)) {
    ;[before, after] = changedExcerpt(field.before, field.after, budget)
    lines = changeLines(before, after, card.room)
  }
  if (before.length + after.length + 3 <= card.room) value(inlineChange(before, after))
  else for (const spans of lines) value(spans)
}

/** Space between two members on one line (SVG text draws a run of spaces as one). */
const memberGap = ' '
/** The sign before each member a list lost, and each it gained. */
const memberSigns = {removed: '− ', added: '+ '} as const

/** Characters a list's members take on one line, signs and gaps included: a card needs no more to show them unwrapped. */
export function membersLength({added, removed}: ListMembers): number {
  const members = [...added, ...removed]
  return (
    members.reduce((sum, member) => sum + memberSigns.added.length + member.length, 0) + Math.max(0, members.length - 1) * memberGap.length
  )
}

/**
 * A list's members lost and gained, each after its sign (`− old`, `+ new`), as many to a line as fit, lost first; a
 * member longer than a line is cut short. Members beyond `valueLineLimit` lines are counted on the last
 * (`and 3 more`), which the detail panel lists.
 */
function writeMembers(card: CardLines, {added, removed}: ListMembers): void {
  const members = [
    ...removed.map(text => ({sign: memberSigns.removed, text, tone: 'was' as const})),
    ...added.map(text => ({sign: memberSigns.added, text, tone: 'now' as const})),
  ]
  const lines: {spans: DiffCardSpan[]; length: number; count: number}[] = []
  for (const member of members) {
    const text = cutText(member.text, Math.max(1, card.room - member.sign.length))
    const spans: DiffCardSpan[] = [
      {text: member.sign, tone: 'arrow'},
      {text, tone: member.tone},
    ]
    const length = member.sign.length + text.length
    const last = lines.at(-1)
    if (last && last.length + memberGap.length + length <= card.room) {
      last.spans.push({text: memberGap}, ...spans)
      last.length += memberGap.length + length
      last.count += 1
    } else lines.push({spans, length, count: 1})
  }
  const limit = diffCardMetrics.valueLineLimit
  const shown = lines.length > limit ? lines.slice(0, limit - 1) : lines
  for (const {spans} of shown) {
    card.lines.push({x: card.left, y: nextLine(card), className: 'node-field-value', identifier: true, spans})
  }
  if (shown.length < lines.length) {
    const more = members.length - shown.reduce((sum, line) => sum + line.count, 0)
    card.lines.push({
      x: card.left,
      y: nextLine(card),
      className: 'node-field-value',
      identifier: false,
      spans: [{text: `and ${more} more`, tone: 'note'}],
    })
  }
}
