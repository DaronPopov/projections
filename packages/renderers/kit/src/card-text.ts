import type {Entity} from '@githubnext/projections-schemas'
import {normalizedRuns, runsFormat, sentenceCase, type EntityChange, type LabelRun} from '@githubnext/projections-renderer-sdk/presentation'
import {svgStatusWidth} from './svg-status.js'
import {statusParts, type StatusPart} from './emphasis.js'
import {cardIconRoom, hasIcon} from './card-icons.js'
import {wrapCut, wrapText, textSegments} from './wrap.js'
import {cardLabelRuns, cutRuns, labelRunsWidth, runAdvance, runStyle, type LabelCut} from './label-runs.js'
import {cardTextMetrics, cardWidthRange, subtitleMetrics, kindLineLength} from './constants.js'
export {cardTextMetrics, cardWidthRange, subtitleMetrics, kindLineLength} from './constants.js'

/** A card's kind line, the small text above its label (see `GraphCanvasProps.kindLine` and `entityKindLine`). */
export interface KindLineText {
  /** The text as drawn; a long one is cut at its end, after its note gives way (see `kindText`). */
  text: string
  /** Draw `text` in monospace, as code (a resource type, a qualified name); sans when unset. */
  identifier?: boolean
  /**
   * Text after the kind line in sans, after a ` · ` (`aws_db_instance · Replace`); `Inferred` follows it when the
   * entity is inferred.
   */
  note?: string
  /**
   * The note describes the view around the entity, not the entity: a count of what else it shows or leaves out, which
   * differs as what a view shows differs. It is marked as context (`contextAttribute`), which the renderer checks don't
   * compare across views, and stays out of the card's tooltip.
   */
  context?: boolean
}

/**
 * An entity kind as a card shows it when the renderer gives no kind line of its own. A plain word or phrase
 * (`resource`, `data-source`, `message_queue`) is a category, so it reads as a label in sentence case ("Resource",
 * "Data source", and "npm package", whose name is lowercase; see `sentenceCase`); anything code-like (dots, slashes,
 * colons, inner capitals, digits) is data, shown verbatim in mono.
 */
export function entityKindLine(kind: string): KindLineText {
  if (!/^[a-z]+(?:[-_ ][a-z]+)*$/u.test(kind)) return {text: kind, identifier: true}
  return {text: sentenceCase(kind.replaceAll(/[-_]+/gu, ' '))}
}

/**
 * The room for one row of text in a card's footer band (a change line such as `Lifetime Scoped → Singleton`, above
 * the status), in card units: the card's `width` less its text inset on each side. Footer rows are centred on the
 * card (see `SvgFooterRow`), so text laid out within this keeps the inset from both sides; longer text wraps onto
 * more rows.
 */
export function cardFooterRoom(width: number): number {
  return width - 2 * cardTextMetrics.inset
}

/** The style text is drawn in on a card: code in monospace, human text in sans, and a sans label in semibold. */
export type CardTextStyle = 'mono' | 'prose' | 'label'

/** Width of `text` drawn in `style`, in card units, at `textScale` times the default size. */
export function cardTextWidth(text: string, style: CardTextStyle, textScale = 1): number {
  const m = cardTextMetrics
  return text.length * (style === 'mono' ? m.monoAdvance : style === 'prose' ? m.proseAdvance : m.labelAdvance) * textScale
}

/** `text` cut to at most `room` characters: whole when it fits, else its start and an ellipsis. */
export function cutText(text: string, room: number): string {
  return text.length <= room ? text : `${text.slice(0, Math.max(1, room - 1))}…`
}

/**
 * Human text in sans on lines `room` card units wide: whole words fill each line (a word wider than a line is cut), and
 * text needing more than `max` lines ends its last in an ellipsis. Empty text is no lines.
 */
export function proseLines(text: string, room: number, textScale = 1, max: number = subtitleMetrics.lines): string[] {
  const fits = Math.max(1, Math.floor(room / cardTextWidth('x', 'prose', textScale)))
  const words = text.split(/\s+/u).filter(Boolean)
  const lines: string[] = []
  let line = ''
  for (const word of words) {
    const next = line ? `${line} ${word}` : word
    if (next.length <= fits) {
      line = next
      continue
    }
    if (line) lines.push(line)
    line = word
    if (lines.length === max) {
      line = ''
      break
    }
  }
  if (line) lines.push(line)
  const cut = lines.length > max || lines.join(' ').length < words.join(' ').length
  const shown = lines.slice(0, max).map(item => cutText(item, fits))
  if (cut && shown.length) {
    shown[shown.length - 1] = `${shown
      .at(-1)!
      .slice(0, Math.max(1, fits - 1))
      .replace(/\s+$/u, '')}…`
  }
  return shown
}

/** How many characters of a card's label fit on a line of a card `width` wide, with `reserve` kept free at its right. */
export function labelRoom(width: number, prose: boolean, textScale = 1, reserve = 0): number {
  return Math.floor((width - 2 * cardTextMetrics.inset - reserve) / cardTextWidth('x', prose ? 'label' : 'mono', textScale))
}

/**
 * A card's label on lines of `room` characters: whole on one when it fits, else wrapped after its dots, slashes and
 * other separators, or before a capital inside a camelCase name or an opening bracket (see `wrapText`), onto at most `max` lines, the last
 * ending in an ellipsis when that isn't enough or a word is longer than a line. With `max` 1 (the default) a longer
 * label is cut to one line.
 */
export function cardLabelLines(label: string, room: number, max = 1): string[] {
  if (label.length <= room || max <= 1) return [cutText(label, room)]
  const lines = wrapText(label, room)
  if (lines.length <= max) return lines
  return [...lines.slice(0, max - 1), cutText(lines.slice(max - 1).join(''), room)]
}

/**
 * The fewest characters a line of a label wrapped onto at most `max` lines needs (see `cardLabelLines`): its whole
 * length when it fits in `room`, else the narrowest line that wraps it onto no more lines than `room` does, so a long
 * name takes a balanced block, not one long line and a short one.
 */
export function wrappedLabelRoom(label: string, room: number, max = 1): number {
  if (label.length <= room) return label.length
  if (max <= 1) return room
  const lines = Math.min(max, wrapText(label, room).length)
  for (let narrower = Math.ceil(label.length / lines); narrower < room; narrower++) {
    const wrapped = wrapText(label, narrower)
    // A narrower line that cuts a word the room keeps whole is no narrower block.
    if (wrapped.length <= lines && wrapCut(label, wrapped) === wrapCut(label, wrapText(label, room))) return narrower
  }
  return room
}

/**
 * The card label width rule: the width a card's label needs, in card units, drawn in `style`. A label longer than
 * `room` characters (a line of the widest card) that wraps onto at most `lines` lines needs only the widest line of the
 * balanced block it wraps onto (see `wrappedLabelRoom`); otherwise, including a label cut short at the widest card, its
 * whole length. Every graph card sizes its label by it, a revision's (`graphCardWidth`) and a diff's
 * (`diffCardText`), so a graph of long dotted names (`GraphCanvasProps.labelLines`) is as narrow in diff mode as in
 * the others.
 */
export function cardLabelWidth(label: string, style: 'mono' | 'label', room: number, lines = 1, textScale = 1): number {
  const wrapped = wrappedLabelRoom(label, room, lines)
  return wrapped < room ? wrapped * cardTextWidth('x', style, textScale) : cardTextWidth(label, style, textScale)
}

/**
 * The card label wrap rule: the characters a line of a label holds on a card whose label lines hold `fits` (both
 * counted in the label's own style), when it may wrap onto `lines` lines on lines of `room` characters (a line of the
 * widest card). Where it wraps onto a narrower balanced block (`wrappedLabelRoom`, the block `cardLabelWidth` sizes
 * the card for), it breaks at that block's width, so where an unchanged card's label breaks depends on the label
 * alone, never on the width its graph's cards share. Otherwise (one line, a label that fits, or a word longer than a
 * line, which no narrower block holds) it uses all the card holds, `fits`.
 */
export function cardLabelWrapRoom(label: string, room: number, fits: number, lines = 1): number {
  const block = wrappedLabelRoom(label, room, lines)
  return lines > 1 && block < room ? Math.min(fits, block) : fits
}

/**
 * A kind line cut to `room` characters: whole when it fits, else its start and an ellipsis (see `cutText`). A kind is
 * read from its start, so it is never cut there; a card cuts its note before its kind (see `GraphCanvasProps.kindLine`).
 */
export function kindText(text: string, room = kindLineLength): string {
  return cutText(text, Math.max(1, room))
}

/** A detail (a version) as a card shows it: at most `cardTextMetrics.detailLength` characters. */
export function detailText(text: string): string {
  return cutText(text, cardTextMetrics.detailLength)
}

/** The note after a kind line (the renderer's, then `Inferred`), or nothing. */
export function kindNote(kind: KindLineText | undefined, inferred: boolean): string {
  return [kind?.note, inferred ? 'Inferred' : undefined].filter(Boolean).join(' · ')
}

/** How many characters a kind line's note starts with that describe the view around its card (`KindLineText.context`). */
export function contextLength(kind: KindLineText | undefined): number {
  return kind?.context && kind.note ? kind.note.length : 0
}

/**
 * A kind line's note as shown, in parts: its first `context` characters, the renderer's note that describes the view
 * around the card (see `contextLength`), then the rest, `Inferred` say, which describes the card.
 */
export function noteParts(shown: string, context: number): {text: string; context: boolean}[] {
  return [
    {text: shown.slice(0, context), context: true},
    {text: shown.slice(context), context: false},
  ].filter(part => part.text)
}

/** What decides a graph card's width, besides its entity: the renderer's card text (see `GraphCanvasProps`). */
export interface GraphCardText {
  /** The renderer's kind line for an entity (`GraphCanvasProps.kindLine`); `entityKindLine` of its kind otherwise. */
  kindLine?: ((entity: Entity) => KindLineText | undefined) | undefined
  /** A short code identifier right of the kind line, such as a version, cut to `cardTextMetrics.detailLength`. */
  detail?: ((entity: Entity) => string | undefined) | undefined
  /** Whether an entity's label is human language, measured in semibold sans whole (`cardLabelRuns`). */
  prose?: ((entity: Entity) => boolean) | undefined
  /** Each entity's label as runs of code and text, each measured in its font; code whole when absent. */
  labelRuns?: ((entity: Entity) => readonly LabelRun[]) | undefined
  /** A card's icon before its kind line (`GraphCanvasProps.icon`), which the kind line makes room for. */
  icon?: ((entity: Entity) => string | undefined) | undefined
  /**
   * In a comparison, the parts of a row's status footer (the domain's wording, else the comparison's own), which the
   * card makes room for; leave it out for one revision, which has no status.
   */
  status?: ((row: EntityChange<Entity>) => readonly StatusPart[] | undefined) | undefined
  /** Whether the card shows a comparison, so its width also holds the status footer; one revision has none. */
  comparing?: boolean
  /** Most lines a label wraps onto (`GraphCanvasProps.labelLines`): the card then needs only its widest line's width. */
  labelLines?: number | undefined
  /** The theme's extra-small type size over the default 12: text, and the cards that hold it, scale with it. */
  textScale?: number
}

/**
 * The width a graph card's text needs: its widest line in either revision (the kind line with its icon, its note and
 * the detail at its right, the label or its widest wrapped line, and in a comparison the status footer), between
 * `cardWidthRange.min` and `.max`, rounded up to a multiple of 4. A graph's cards share the widest of their widths
 * (see `graphCardsWidth`), the same at every progress, so no card resizes while scrubbing.
 */
export function graphCardWidth(row: EntityChange<Entity>, text: GraphCardText = {}): number {
  const m = cardTextMetrics
  const scale = text.textScale ?? 1
  const sides = [row.before, row.after].filter((side): side is Entity => side !== undefined)
  const details = sides.map(side => text.detail?.(side)).filter((value): value is string => Boolean(value))
  const detail = Math.max(0, ...details.map(value => cardTextWidth(detailText(value), 'mono', scale)))
  const iconRoom = hasIcon(row, text.icon) ? cardIconRoom : 0
  const runsOf = cardLabelRuns(text)
  let need = 0
  for (const entity of sides) {
    // A label that wraps needs only its widest line; one cut short, the widest card (the card label width rule).
    const room = cardWidthRange.max - 2 * m.inset
    const label = labelRunsCardWidth(runsOf(entity), room, entity.kind === 'file' ? 1 : text.labelLines, scale)
    if (entity.kind === 'file') {
      need = Math.max(need, m.fileInset + label + m.inset)
      continue
    }
    const kind = text.kindLine?.(entity) ?? entityKindLine(entity.kind)
    const note = kindNote(kind, entity.confidence === 'inferred')
    const kindWidth =
      iconRoom +
      cardTextWidth(kind.text, kind.identifier ? 'mono' : 'prose', scale) +
      (note ? cardTextWidth(` · ${note}`, 'prose', scale) : 0)
    need = Math.max(need, 2 * m.inset + Math.max(label, kindWidth + (detail ? m.detailGap + detail : 0)))
  }
  if (text.comparing) {
    const parts = text.status?.(row) ?? statusParts(row)
    need = Math.max(need, 2 * m.inset + svgStatusWidth(parts, row, scale))
  }
  // An icon takes room of its own: the widest card is that much wider, so its text keeps the room it had.
  return Math.min(cardWidthRange.max + Math.ceil(iconRoom), Math.max(cardWidthRange.min, Math.ceil(need / 4) * 4))
}

/** The one width a graph's cards share: the widest any of its rows' text needs (see `graphCardWidth`). */
export function graphCardsWidth(rows: readonly EntityChange<Entity>[], text: GraphCardText = {}): number {
  return rows.reduce<number>((widest, row) => Math.max(widest, graphCardWidth(row, text)), cardWidthRange.min)
}

/** The runs a single run's lines make: each line one run of its format. */
const asRuns = (lines: readonly string[], format: LabelRun['format']): LabelRun[][] => lines.map(text => (text ? [{text, format}] : []))

/** Pieces a line of mixed runs may break between: each run's break opportunities (`textSegments`), and its ends. */
function pieces(runs: readonly LabelRun[]): LabelRun[] {
  return runs.flatMap(run => textSegments(run.text).map(text => ({text, format: run.format})))
}

/** The width of a line less the spaces it ends in, which don't count against its room. */
function lineWidth(line: readonly LabelRun[], textScale: number): number {
  const last = line.at(-1)
  if (!last) return 0
  return labelRunsWidth([...line.slice(0, -1), {text: last.text.trimEnd(), format: last.format}], textScale)
}

/**
 * A label's runs on lines `room` card units wide, each run in its own font. Runs of one format are laid out as a card
 * label of that font always was (`cardLabelLines`, by characters of its advance), so declaring a format never moves a
 * line break. Mixed runs fill each line with whole pieces (`pieces`: between runs and at each run's break
 * opportunities), and a label needing more than `max` lines, or a piece wider than a line, has its last line cut
 * (`cutRuns`, at its `end` or `start`). An empty label is one empty line.
 */
export function labelRunLines(runs: readonly LabelRun[], room: number, max = 1, textScale = 1, cut: LabelCut = 'end'): LabelRun[][] {
  const format = runsFormat(runs)
  if (format !== 'mixed') {
    const text = runs.map(run => run.text).join('')
    const characters = Math.floor(room / runAdvance(format, textScale))
    if (cut === 'start' && max <= 1) return [cutRuns(runs, room, textScale, 'start')]
    return asRuns(cardLabelLines(text, characters, max), format)
  }
  if (max <= 1 || labelRunsWidth(runs, textScale) <= room) return [cutRuns(runs, room, textScale, cut)]
  const lines: LabelRun[][] = []
  let line: LabelRun[] = []
  const all = pieces(runs)
  for (const [index, piece] of all.entries()) {
    if (lineWidth([...line, piece], textScale) <= room) {
      line.push(piece)
      continue
    }
    // The last line, or a piece wider than a whole line: what is left is cut to fit.
    if (lines.length === max - 1 || !line.length) {
      lines.push(cutRuns([...line, ...all.slice(index)], room, textScale, 'end'))
      return lines.map(normalizedRuns)
    }
    lines.push(line)
    line = [piece]
  }
  lines.push(line)
  return lines.map(normalizedRuns)
}

/**
 * The width a card's label needs, as `cardLabelWidth` measures one in a single font: runs of one format exactly as it
 * does; mixed runs their widest line when they wrap onto at most `lines` lines in `room` card units (the widest
 * card's label room), else their whole width.
 */
export function labelRunsCardWidth(runs: readonly LabelRun[], room: number, lines = 1, textScale = 1): number {
  const format = runsFormat(runs)
  if (format !== 'mixed') {
    const characters = Math.floor(room / runAdvance(format, textScale))
    return cardLabelWidth(runs.map(run => run.text).join(''), runStyle(format), characters, lines, textScale)
  }
  const whole = labelRunsWidth(runs, textScale)
  if (whole <= room || lines <= 1) return whole
  return Math.max(...labelRunLines(runs, room, lines, textScale).map(line => lineWidth(line, textScale)))
}
