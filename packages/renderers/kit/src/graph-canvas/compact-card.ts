// Compact cards: a card that stands for items with no change of their own (a group of unchanged neighbours) is drawn as
// one quiet line, so it is present and opens, but reads as less than the items around it.
import {cardTextWidth, cutText} from '../card-text.js'
import {cardIconRoom} from '../card-icons.js'
import {cardWidthRange, compactCardMetrics, expanderMetrics} from '../constants.js'
export {compactCardMetrics} from '../constants.js'

/** What a compact card shows: its label, whether it has an icon before it, and whether it opens (an expander). */
export interface CompactCardText {
  label: string
  icon: boolean
  expander: boolean
  /** The theme's card text size over the default (see `GraphCardText.textScale`). */
  textScale?: number | undefined
  /**
   * The widest the card may be, such as a renderer's own card width: by default the widest graph card, with an icon's
   * room on a card with an icon (`cardWidthRange.max`, `cardIconRoom`).
   */
  max?: number | undefined
}

/** A compact card's size, in card units, and its label as drawn: whole, or cut short to fit (see `compactCard`). */
export interface CompactCard {
  width: number
  height: number
  label: string
}

/**
 * A compact card (`GraphCanvasProps.compact`), the same in every layout: one line (`compactCardMetrics.height`), with no
 * kind line and no status footer, since what it stands for has no change; as wide as its icon, its label in the text
 * font and its expander need between its insets, rounded up to an even unit, but no wider than `max` (the widest graph
 * card by default, rounded down to an even unit), its label then cut short with an ellipsis. It is laid out at this size
 * (`GraphTransitionOptions.heights`, `widths`), so its relationships meet its border.
 */
export function compactCard(text: CompactCardText): CompactCard {
  const {inset, gap, height} = compactCardMetrics
  const scale = text.textScale ?? 1
  const around = inset + (text.icon ? cardIconRoom : 0) + (text.expander ? gap + expanderMetrics.size : 0) + inset
  // An even width, so the card's sides fall on whole units either side of its centre.
  const max = 2 * Math.floor((text.max ?? cardWidthRange.max + (text.icon ? cardIconRoom : 0)) / 2)
  const width = Math.min(2 * Math.ceil((around + cardTextWidth(text.label, 'prose', scale)) / 2), max)
  const room = Math.floor((width - around) / cardTextWidth('x', 'prose', scale))
  return {width, height, label: cutText(text.label, room)}
}
