/**
 * Data is shown whole. Every name, type, key and value in the schema is
 * measured in the font it is drawn with, cards are sized to fit their text on
 * one line where the frame has room, and where it doesn't, text wraps at its
 * natural break points (after `_`, `.`, `/`, `-`, `,` or a space, and at case
 * and digit boundaries) and its row or header grows. A word wider than a whole
 * line is cut with an ellipsis, never broken, and shown whole in its tooltip. The layout and the view share these break points: the layout counts
 * lines with `wrapText`, and the view draws each of those lines as a line of
 * its own (`Breakable`), so the browser's lines are the same.
 */
import {wrapText} from './wrap.js'
import {smallestTextPx, textMetrics} from './constants.js'
export {textMetrics} from './constants.js'

/**
 * What a text is: a card's name, its kind label (`enum`, `view`), a column's name or type, a key's text or name, an
 * enum value, or a status word (`Modified`).
 */
export type TextRole = 'name' | 'kind' | 'column' | 'type' | 'key' | 'value' | 'status'

/** Width of `text` in CSS pixels, in the font its role is drawn with. */
export type MeasureText = (role: TextRole, text: string) => number

/** Card and row widths that aren't text, in CSS pixels (styles.css). */
export interface TextChrome {
  /** The card's edge, each side: its header and rows lie inside it. */
  edge: number
  headerPad: number
  headerGap: number
  /** The subject icon before a card's name (`table`, `symbol`) and the gap after it. */
  headerIcon: number
  /** A status part's icon and the gap after it, and the gap between parts. */
  statusIcon: number
  statusGap: number
  rowPadLeft: number
  rowPadRight: number
  rowGap: number
  /** The key marker cell (`PK`, `FK`, `IX`…). */
  marker: number
  /** The row's status glyph cell. */
  glyph: number
  /** A value pill's padding and border, across; the gap around a value change's arrow, and the arrow (diff mode). */
  pillPad: number
  valueGap: number
  /**
   * The size of the smallest text a card draws, CSS px (styles.css's `--projections-font-size-xs`): what sets the scale a
   * view opens at when fitting would draw it below the kit's opening floor (`openingFloorPx`, `useOpeningFloor`).
   */
  smallestText: number
}

export const defaultChrome: TextChrome = {
  edge: 1,
  headerPad: 12,
  headerGap: 12,
  headerIcon: 22,
  statusIcon: 15.6,
  statusGap: 8,
  rowPadLeft: 8,
  rowPadRight: 12,
  rowGap: 8,
  marker: 21,
  glyph: 16,
  pillPad: 16,
  valueGap: 4,
  smallestText: smallestTextPx,
}

/** An estimate for when no fonts can be measured (tests, server rendering): monospace data, sans labels. */
export const estimateText: MeasureText = (role, text) => {
  const size = role === 'name' || role === 'column' ? 14 : 12
  return text.length * size * (role === 'kind' || role === 'status' ? 0.6 : 0.62)
}

export {segments, subsegments, words, wrapCut, wrapText} from './wrap.js'

/** What a card row draws, in each version it has. */
export type RowText =
  | {kind: 'column'; name: string; type: string}
  | {kind: 'key'; text: string; name?: string | undefined}
  | {kind: 'value'; text: string}
  /** Diff mode: a change line under a row, its word (`Type changed`) and the old and new values it shows as pills. */
  | {
      kind: 'change'
      word: string
      /** The data field the line is about, drawn in code before its word (`maxLength` `changed`). */
      field?: string | undefined
      before?: string | undefined
      after?: string | undefined
      /** A list's change as the text it is drawn as (`listChangeText`), in place of the two values as pills. */
      list?: string | undefined
    }

/** A card's name and kind label (`enum`, `view`), in each version it has, and the status words it can show (`Modified`). */
export interface CardText {
  label: string
  kind?: string | undefined
  status?: readonly string[] | undefined
  /** Diff mode: a renamed card's old name; the header shows old → new as value pills. */
  rename?: string | undefined
}

/**
 * Where a text is wrapped: a header's name, a row's part, a value pill in a change line, a pill in a header, or a change
 * line's own text under its word (a list change).
 */
export type TextArea = 'header' | 'row' | 'pill' | 'header-pill' | 'value'

export interface TextSizer {
  /** The card's edge, each side (the measured border width): its header and rows lie inside it. */
  edge: number
  /** The narrowest card that shows this card's header and every row's text on one line. */
  cardNeed: (card: string, rows: readonly string[]) => number
  /** The header's height on a card `width` wide: one line when it fits, else its name wraps and the kind and status go under it. */
  header: (card: string, width: number) => number
  /** The row's height on a card `width` wide, tall enough for its widest version. */
  row: (id: string, width: number) => number
  /** The header's status cell: room for the status words this card shows, none for a card the comparison doesn't change. */
  status: (card: string) => number
  /**
   * The lines a card `width` wide draws `text` in: the text whole when its header or row fits on one line and the text
   * fits its area, else as wrapped (or cut) in its area (a header's name, a row's part, a value pill), exactly as the
   * heights above count them.
   */
  lines: (role: TextRole, text: string, width: number, fits: boolean, area?: TextArea) => string[]
}

/**
 * Sizes cards, headers and rows from what they show (`cards`, `rows`: every
 * version of each), measured with `measure`. Results are cached per width.
 */
export function createTextSizer(
  cards: (id: string) => readonly CardText[],
  rows: (id: string) => readonly RowText[],
  measure: MeasureText = estimateText,
  chrome: TextChrome = defaultChrome,
): TextSizer {
  const {line, rowPad, header, headerLine, headerPad, slack} = textMetrics
  const widths = new Map<string, number>()
  const width = (role: TextRole, text: string) => {
    const key = `${role}\u0000${text}`
    let value = widths.get(key)
    if (value === undefined) widths.set(key, (value = measure(role, text)))
    return value
  }
  // Every line is drawn as a line of its own (`Breakable`), so a line the layout fits needs no spare room: the browser
  // can't wrap it. Fitting it with room spare left a name the browser draws on one line counted as two, a blank line
  // under it.
  const wrapped = (role: TextRole, text: string, room: number) => wrapText(text, room, piece => width(role, piece))
  const lines = (role: TextRole, text: string, room: number) => wrapped(role, text, room).length
  const rowChrome = 2 * chrome.edge + chrome.rowPadLeft + chrome.marker + chrome.rowGap + chrome.rowGap + chrome.glyph + chrome.rowPadRight
  /** A header's padding, its subject icon and the card's edges, across. */
  const headerChrome = 2 * (chrome.edge + chrome.headerPad) + chrome.headerIcon
  const pill = (text: string) => width('type', text) + chrome.pillPad
  const arrow = () => width('kind', '→') + 2 * chrome.valueGap
  /** One line's width for a row's text (the columns and the name of a key, a column's name and type). */
  const rowText = (row: RowText): number => {
    if (row.kind === 'column') return width('column', row.name) + chrome.rowGap + width('type', row.type)
    if (row.kind === 'key') return width('key', row.text) + (row.name ? chrome.rowGap + width('key', row.name) : 0)
    if (row.kind === 'value') return width('value', row.text)
    // A change line has no key marker or glyph cell.
    const cells = chrome.marker + 2 * chrome.rowGap + chrome.glyph
    // The field a line is about is code, a space before its word.
    const words = width('kind', row.word) + (row.field === undefined ? 0 : width('type', row.field) + width('kind', ' '))
    if (row.list !== undefined) return words + chrome.rowGap + width('type', row.list) - cells
    return (
      words +
      (row.before !== undefined || row.after !== undefined ? chrome.rowGap : 0) +
      (row.before !== undefined ? pill(row.before) : 0) +
      (row.before !== undefined && row.after !== undefined ? arrow() : 0) +
      (row.after !== undefined ? pill(row.after) : 0) -
      cells
    )
  }
  /** A row's lines when its text wraps: each part's, under the one before. */
  const rowLines = (row: Exclude<RowText, {kind: 'change'}>, room: number): number => {
    if (row.kind === 'column') return lines('column', row.name, room) + lines('type', row.type, room)
    if (row.kind === 'key') return lines('key', row.text, room) + (row.name ? lines('key', row.name, room) : 0)
    return lines('value', row.text, room)
  }
  const statusOf = (text: CardText) =>
    (text.status ?? []).reduce((sum, word, index) => sum + (index ? chrome.statusGap : 0) + chrome.statusIcon + width('status', word), 0)
  const status = (card: string) =>
    Math.ceil(
      Math.max(0, ...cards(card).map(statusOf)) + (cards(card).some(text => (text.status?.length ?? 0) > 0) ? textMetrics.slack : 0),
    )
  const headerText = (card: CardText, cell: number) =>
    (card.rename ? pill(card.rename) + arrow() + pill(card.label) : width('name', card.label)) +
    (card.kind ? chrome.headerGap + width('kind', card.kind) : 0) +
    (cell ? chrome.headerGap + cell : 0)
  const rooms = (cardWidth: number): Record<TextArea, number> => ({
    header: cardWidth - headerChrome,
    'header-pill': cardWidth - headerChrome - chrome.pillPad,
    row: cardWidth - rowChrome,
    pill: cardWidth - 2 * chrome.edge - chrome.rowPadLeft - chrome.rowPadRight - chrome.pillPad,
    value: cardWidth - 2 * chrome.edge - chrome.rowPadLeft - chrome.rowPadRight,
  })
  const cache = new Map<string, number>()
  const cached = (key: string, compute: () => number) => {
    let value = cache.get(key)
    if (value === undefined) cache.set(key, (value = compute()))
    return value
  }
  return {
    edge: chrome.edge,
    cardNeed: (card, ids) =>
      Math.ceil(
        Math.max(
          ...cards(card).map(text => headerChrome + headerText(text, status(card))),
          ...ids.flatMap(id => rows(id).map(row => rowChrome + rowText(row))),
        ) + slack,
      ),
    header: (card, cardWidth) =>
      cached(`h\u0000${card}\u0000${cardWidth}`, () => {
        const versions = cards(card)
        if (versions.every(text => headerChrome + headerText(text, status(card)) + slack <= cardWidth)) return header
        const room = rooms(cardWidth)
        return Math.max(
          ...versions.map(text =>
            text.rename
              ? // Old and new names as stacked pills, then the kind and status.
                2 * headerPad +
                headerLine +
                [text.rename, text.label].reduce((sum, name) => sum + line * lines('type', name, room['header-pill']) + 4, 0)
              : 2 * headerPad + headerLine * (lines('name', text.label, room.header) + 1),
          ),
        )
      }),
    row: (id, cardWidth) =>
      cached(`r\u0000${id}\u0000${cardWidth}`, () => {
        const room = rooms(cardWidth)
        return Math.max(
          line + 2 * rowPad,
          ...rows(id).map(row => {
            if (rowText(row) + slack <= room.row) return line + 2 * rowPad
            // The word, then a list change's lines under it.
            if (row.kind === 'change' && row.list !== undefined) return 2 * rowPad + line + line * lines('type', row.list, room.value)
            if (row.kind === 'change')
            // The word, then each value pill under it: its lines, its border and a gap.
            {
              return (
                2 * rowPad +
                line +
                [row.before, row.after].reduce(
                  (sum, value) => (value === undefined ? sum : sum + line * lines('type', value, room.pill) + 4),
                  0,
                )
              )
            }
            const count = rowLines(row, room.row)
            return line * count + 2 * rowPad
          }),
        )
      }),
    status,
    lines: (role, text, cardWidth, fits, area = role === 'name' ? 'header' : 'row') => {
      const room = rooms(cardWidth)[area]
      // A row of one word wider than its line is one line tall too: that word is still drawn cut.
      return fits && width(role, text) + slack <= room ? [text] : wrapped(role, text, room)
    },
  }
}
