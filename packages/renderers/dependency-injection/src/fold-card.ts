// A fold's card as the kit draws a compact card (one line: its icon, what it holds and its expander), sized for the
// layout and the router. TODO(#660): use the kit's `compactCard` with `max: diMetrics.width` once #660 exports it, and
// drop this copy of its rule.
import {cardIconRoom, cardTextMetrics, cutText} from '@githubnext/projections-renderer-kit'
import {foldCardMetrics} from './constants.js'
import {diMetrics} from './geometry.js'

/** What a fold card says it holds: `50 unchanged registrations`. */
export function foldCount(count: number): string {
  return `${count.toLocaleString('en-US')} unchanged ${count === 1 ? 'registration' : 'registrations'}`
}

/**
 * A fold card's size and its label as drawn: as wide as its icon, `label` and expander need between its insets,
 * rounded up to an even number so its centre falls on a whole pixel, and at most as wide as the renderer's other cards
 * (`diMetrics.width`, where the kit caps a compact card at its graph cards' widest, too narrow for "21 unchanged
 * registrations"), the label cut to fit that.
 */
export function foldCard(label: string): {width: number; height: number; label: string} {
  const {inset, gap, expander, height} = foldCardMetrics
  const chrome = 2 * inset + cardIconRoom + gap + expander
  const wanted = chrome + label.length * cardTextMetrics.proseAdvance
  const width = Math.min(diMetrics.width, 2 * Math.ceil(wanted / 2))
  return {width, height, label: cutText(label, Math.floor((width - chrome) / cardTextMetrics.proseAdvance))}
}
