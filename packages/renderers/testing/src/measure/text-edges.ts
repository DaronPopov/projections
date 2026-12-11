// Text drawn where its boxes don't hold it: before the start of a box that cuts it with an ellipsis, and past its
// item's top or bottom.
import {describe, visible} from './paint.js'
import {paddingBox, rounded, textTolerance, type Ink, type Measured} from './text-geometry.js'

/**
 * How far text starts before the start of the box that cuts it with an ellipsis, which only ever hides a line's end:
 * text an inherited negative `text-indent` pulls back hides its first letters. A right-to-left box starts at its right
 * and ends at its left, where its ellipsis hides what overflows it (a name cut at its start, its left-to-right text
 * isolated inside it).
 */
function cutStart(text: Measured): {clipper: HTMLElement; amount: number} | undefined {
  for (let node: HTMLElement | null = text.block; node && node !== document.documentElement; node = node.parentElement) {
    const style = getComputedStyle(node)
    if (style.textOverflow !== 'ellipsis' || !['hidden', 'clip'].includes(style.overflowX)) continue
    const box = paddingBox(node, style)
    const rtl = style.direction === 'rtl'
    const before = Math.max(...text.fragments.map(fragment => (rtl ? fragment.right - box.right : box.left - fragment.left))) / text.scale
    // A box that keeps the start in view may sit in one further out that doesn't.
    if (before > textTolerance) return {clipper: node, amount: before}
  }
  return undefined
}

interface Box {
  top: number
  bottom: number
  left: number
  right: number
}

/** Whether a box overlaps another item's, one shown and neither inside the item nor holding it. */
function overItem(item: Element, box: Box): boolean {
  return [...document.querySelectorAll('[data-entity-id]')].some(other => {
    if (other === item || other.contains(item) || item.contains(other) || !visible(other)) return false
    const at = other.getBoundingClientRect()
    return at.width > 0 && at.height > 0 && box.left < at.right && box.right > at.left && box.top < at.bottom && box.bottom > at.top
  })
}

/**
 * Where a text's ancestors let it show: inside every box whose overflow clips or scrolls it, on the axes it does.
 * Undefined under a line clamp, which hides lines whole.
 */
function shownArea(text: Measured): Box | undefined {
  let shown: Box = {top: -Infinity, bottom: Infinity, left: -Infinity, right: Infinity}
  for (let node: HTMLElement | null = text.block; node && node !== document.documentElement; node = node.parentElement) {
    const style = getComputedStyle(node)
    if ((style.getPropertyValue('-webkit-line-clamp') || 'none') !== 'none') return undefined
    const [across, down] = [style.overflowX !== 'visible', style.overflowY !== 'visible']
    if (!across && !down) continue
    const box = paddingBox(node, style)
    shown = {
      top: down ? Math.max(shown.top, box.top) : shown.top,
      bottom: down ? Math.min(shown.bottom, box.bottom) : shown.bottom,
      left: across ? Math.max(shown.left, box.left) : shown.left,
      right: across ? Math.min(shown.right, box.right) : shown.right,
    }
  }
  return shown
}

/**
 * How far an item's text is drawn past the top or bottom of the item (the nearest element with a `data-entity-id`),
 * over another item beside it: a row that keeps a fixed height while its text wraps onto more lines. Only what its
 * ancestors' overflow shows counts; text hanging past its item into room left for it (a status tab under a pill), or
 * over an item that isn't shown, draws over nothing and passes.
 */
function pastItem(text: Measured, lineInk: LineInk): {item: Element; amount: number; side: 'top' | 'bottom'} | undefined {
  const item = text.node.parentElement?.closest('[data-entity-id]')
  const shown = shownArea(text)
  if (!item || item.closest('svg') || !shown) return undefined
  const box = item.getBoundingClientRect()
  let found: {item: Element; amount: number; side: 'top' | 'bottom'} | undefined
  for (const fragment of text.fragments) {
    const [left, right] = [Math.max(fragment.left, shown.left), Math.min(fragment.right, shown.right)]
    const baseline = fragment.top + text.baseline * text.scale
    // The line's ink, from its baseline and its glyphs' reach above and below it, not its font's box, where its
    // ancestors show it.
    const over = (ink: Ink) => {
      const line = {
        top: Math.max(baseline - ink.ascent * text.scale, shown.top),
        bottom: Math.min(baseline + ink.descent * text.scale, shown.bottom),
        left,
        right,
      }
      if (line.bottom <= line.top || line.right <= line.left) return undefined
      // Either side's part of the line outside the item, never the gap between a line wholly outside it and the item:
      // the furthest that is drawn over another item.
      const sides = [
        {side: 'top' as const, amount: (box.top - line.top) / text.scale, outside: {...line, bottom: Math.min(line.bottom, box.top)}},
        {side: 'bottom' as const, amount: (line.bottom - box.bottom) / text.scale, outside: {...line, top: Math.max(line.top, box.bottom)}},
      ]
      let most: {item: Element; amount: number; side: 'top' | 'bottom'} | undefined
      for (const {side, amount, outside} of sides) {
        if (amount > textTolerance && (!most || amount > most.amount) && overItem(item, outside)) most = {item, amount, side}
      }
      return most
    }
    // The whole text's ink first, an upper bound; where that finds an overlap, again by the characters on this line.
    if (!over(text.ink)) continue
    const ink = lineInk(fragment, left, right)
    const past = ink && over(ink)
    if (past && (!found || past.amount > found.amount)) found = past
  }
  return found
}

/** The ink of the characters a text draws on one line fragment between two x positions. */
export type LineInk = (fragment: DOMRect, left: number, right: number) => Ink | undefined

/** Notes, once per box, text drawn before the start of an ellipsis box and text drawn past its item's top or bottom. */
export function noteEdges(text: Measured, found: Map<string, string>, lineInk: LineInk): void {
  const start = cutStart(text)
  if (start && !found.has(describe(start.clipper))) {
    found.set(
      describe(start.clipper),
      `${describe(start.clipper)} hides the start of its text "${text.text}": it is drawn ${rounded(start.amount)}px before the box's start, where a box that cuts its text with an ellipsis hides it, so reset what pulls it back there (an inherited negative \`text-indent\`)`,
    )
  }
  const past = pastItem(text, lineInk)
  if (past && !found.has(describe(past.item))) {
    found.set(
      describe(past.item),
      `${describe(past.item)}'s text "${text.text}" is drawn ${rounded(past.amount)}px past its ${past.side}, over what is beside it: let the item grow with its text`,
    )
  }
}
