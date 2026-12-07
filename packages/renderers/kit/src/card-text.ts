import type {Entity} from '@githubnext/projections-schemas'
import {sentenceCase, type EntityChange} from '@githubnext/projections-renderer-sdk/presentation'
import {svgStatusWidth} from './svg-status.js'
import {statusParts, type StatusPart} from './emphasis.js'
import {cardIconRoom, hasIcon} from './card-icons.js'
import {wrapCut, wrapText} from './wrap.js'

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
 * Graph card text in card units at the type scale's default extra-small size (12); a theme with another size scales
 * the advances (`textScale`, its size over 12). Advances are rounded up from Projector Mono's 0.62 em (7.44) and
 * Projector Sans's average (6.1 regular, 6.3 semibold), so text never needs more room than a card makes for it.
 */
export const cardTextMetrics = {
  /** Space between a card's sides and its text. */
  inset: 16,
  /** Space a comparison's centred status keeps from the card's sides; a status wider than the rest is cut short. */
  footerInset: 8,
  /** Where a file card's text starts, after its icon. */
  fileInset: 40,
  /** Baselines from a card's top: its first line (the kind line, or a file's path), and the label under a kind line. */
  firstBaseline: 21,
  labelBaseline: 41,
  /** Space between the baselines of a label wrapped onto more lines (see `GraphCanvasProps.labelLines`). */
  labelLine: 16,
  /** Advance of a character of code (identifiers, versions, paths), of human text, and of a semibold label in sans. */
  monoAdvance: 7.5,
  proseAdvance: 6.6,
  labelAdvance: 7,
  /** Space between a kind line (and its note) and the detail at the card's right. */
  detailGap: 8,
  /** Most characters of a detail (a version) a card shows; longer ones end in an ellipsis. */
  detailLength: 14,
} as const

/**
 * The room for one row of text in a card's footer band (a change line such as `Lifetime Scoped → Singleton`, above
 * the status), in card units: the card's `width` less its text inset on each side. Footer rows are centred on the
 * card (see `SvgFooterRow`), so text laid out within this keeps the inset from both sides; longer text wraps onto
 * more rows.
 */
export function cardFooterRoom(width: number): number {
  return width - 2 * cardTextMetrics.inset
}

/**
 * The narrowest and widest graph card, in card units (the widest grows by an icon's room on a card with an icon, see
 * `GraphCanvasProps.icon`). A graph's cards share one width, what its longest card text needs between the two (see
 * `graphCardWidth`), so a graph of short names packs densely and its layers stay aligned;
 * text longer than the widest card holds is cut short with an ellipsis, and the card's tooltip has it whole.
 */
export const cardWidthRange = {min: 112, max: 216} as const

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
 * A card's subtitle (see `GraphCanvasProps.subtitle`): human text under the label, `line` apart, its first baseline
 * `gap` under the text above it, on at most `lines` lines.
 */
export const subtitleMetrics = {line: 16, gap: 17, lines: 3} as const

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

/** Most characters of a kind line a boundary's heading shows; longer ones end in an ellipsis. */
export const kindLineLength = 25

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
  /** Whether an entity's label is human language, measured in semibold sans; otherwise it is measured as code. */
  prose?: ((entity: Entity) => boolean) | undefined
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
  let need = 0
  for (const entity of sides) {
    const style = text.prose?.(entity) ? 'label' : 'mono'
    // A label that wraps needs only its widest line; one cut short, the widest card.
    const room = labelRoom(cardWidthRange.max, style === 'label', scale)
    const wrapped = entity.kind === 'file' ? room : wrappedLabelRoom(entity.label, room, text.labelLines)
    const label = wrapped < room ? wrapped * cardTextWidth('x', style, scale) : cardTextWidth(entity.label, style, scale)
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

/**
 * The width a boundary's heading needs (its icon, its kind's word and its label, as a graph canvas draws a compound
 * boundary's, see `LayoutNode.heading`): the wider of either revision's, so routes keep off it at every progress.
 */
export function boundaryHeadingWidth(row: EntityChange<Entity>, text: Pick<GraphCardText, 'kindLine' | 'icon' | 'textScale'> = {}): number {
  const scale = text.textScale ?? 1
  const iconRoom = hasIcon(row, text.icon) ? cardIconRoom : 0
  const widths = [row.before, row.after].flatMap(entity => {
    if (!entity) return []
    const kind = text.kindLine?.(entity) ?? entityKindLine(entity.kind)
    return [cardTextWidth(`${kind.text}: `, kind.identifier ? 'mono' : 'prose', scale) + cardTextWidth(entity.label, 'mono', scale)]
  })
  return Math.ceil(iconRoom + Math.max(0, ...widths))
}

/** The one width a graph's cards share: the widest any of its rows' text needs (see `graphCardWidth`). */
export function graphCardsWidth(rows: readonly EntityChange<Entity>[], text: GraphCardText = {}): number {
  return rows.reduce<number>((widest, row) => Math.max(widest, graphCardWidth(row, text)), cardWidthRange.min)
}
