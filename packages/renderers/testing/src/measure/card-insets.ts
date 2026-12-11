// How far a kit card's content sits from its top and bottom edges (probe call `cardInsets`).
import type {CardInsets} from '../types.js'
import {cardInsetSteps, lineEdgeReach, lineEdgeSlack} from '../constants.js'
import {colorAlpha, describe, visible, visuallyHidden} from './paint.js'

/** The kit's cards (`EntityCard`): flex columns, so each child keeps its own margins and the children stack in order. */
const cardSelector = '.pk-entity-card'
/**
 * A card's status footer, in a comparison (`pk-entity-card-foot`): it ends the card, its band (`data-change-footer`)
 * ruled off below the body, so the body's inset is measured down to the band, not to the card's edge.
 */
const footSelector = ':scope > .pk-entity-card-foot'
const bandSelector = '[data-change-footer]'
/**
 * The room the kit reserves for a change's status in a card's body, drawn or not: a row's `ChangeStatus` or
 * `ChangeGlyph` (marked `data-change-footer`, as the card's band is). An unchanged row's status draws nothing, but its
 * room is the row's, as the card's own band is the card's (`bodyEnd`): where it wraps onto a line of its own after the
 * row's text, it is still what ends the row, not blank at the card's foot.
 */
const statusSelector = '[data-change-footer]'

const px = (value: string) => Number.parseFloat(value) || 0

/** A vertical extent in the viewport. */
interface Extent {
  top: number
  bottom: number
}

/**
 * The element whose line boxes a run of text sits in: the nearest that isn't inline, as an inline element (inline code,
 * set to `line-height: 0` so it never grows its line) takes the line its block lays out.
 */
function lineOwner(element: Element): Element {
  for (let owner: Element | null = element; owner; owner = owner.parentElement) {
    if (!getComputedStyle(owner).display.startsWith('inline')) return owner
  }
  return element
}

/** Whether an element trims its text box to its text (`text-box`, as the kit's `pk-label` trims to the capitals). */
function trimsText(style: CSSStyleDeclaration): boolean {
  const trim = style.getPropertyValue('text-box-trim')
  return trim !== '' && trim !== 'none'
}

/**
 * The top and bottom of the box a block lays its lines out in, in the viewport: inside its borders and padding (`scale`
 * times them), or, for a block that trims its text box (a `pk-label`), inside its borders alone, as it pads its trimmed
 * text back to its line height and its padding is its lines' own.
 */
function lineEdges(element: Element, scale: number): Extent {
  const box = element.getBoundingClientRect()
  const style = getComputedStyle(element)
  const padding = trimsText(style) ? [0, 0] : [px(style.paddingTop), px(style.paddingBottom)]
  return {
    top: box.top + (px(style.borderTopWidth) + (padding[0] ?? 0)) * scale,
    bottom: box.bottom - (px(style.borderBottomWidth) + (padding[1] ?? 0)) * scale,
  }
}

/** Whether `value` lies from `low` to `high`, give or take `lineEdgeSlack`. */
const within = (value: number, low: number, high: number) => value >= low - lineEdgeSlack && value <= high + lineEdgeSlack

/**
 * A line box's top and bottom, from a run of its text (`rect`, its content area) in the block that lays the line out
 * (its edges `block`, `lineEdges`), whose line height is `lineHeight`. A line box reaches past its runs by less than a
 * line height (by its half-leading, or as far as a taller run on it reaches), and a run reaches past a trimmed line (a
 * label's) by no more than its own height, so where the block's edge lies between a line height above the run's top and
 * its bottom, or between its top and a line height below its bottom, the run is on the block's first (or last) line,
 * and the block's edge is that line's if it is within half a line height (`lineEdgeReach`) of where the line's box would
 * end grown about the run: a block held taller than its line (a `min-height`) keeps its blank foot. Anywhere else the
 * run's content area is grown to the line's height about its middle, as a run in the block's own font sits. A run in
 * another font sits on the line's baseline instead, not its middle: code in a line of words, set in a monospace face
 * whose ascent is taller than its descent in proportion to the words' (as a platform's font metrics may give it), has
 * its content area high in the line, and may make the line taller than its line height; grown about its middle it
 * would end above the line's real bottom, as room under a card's last line that is the line's own.
 */
function lineBox(rect: DOMRect, lineHeight: number, block: Extent): Extent {
  const leading = (lineHeight - rect.height) / 2
  const grown = {top: rect.top - leading, bottom: rect.bottom + leading}
  const reach = lineHeight * lineEdgeReach
  const top = within(block.top, rect.top - lineHeight, rect.bottom) && Math.abs(block.top - grown.top) <= reach
  const bottom = within(block.bottom, rect.top, rect.bottom + lineHeight) && Math.abs(block.bottom - grown.bottom) <= reach
  return {top: top ? block.top : grown.top, bottom: bottom ? block.bottom : grown.bottom}
}

/**
 * The line boxes of a card's visible text, outside its status footer (`foot`): each run's line box (`lineBox`), its
 * line's height `scale` times its block's line height.
 */
function lineBoxes(card: Element, scale: number, foot: Element | null): Extent[] {
  const boxes: Extent[] = []
  const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement
    if (!node.textContent?.trim() || !parent || !visible(parent) || foot?.contains(parent)) continue
    const style = getComputedStyle(parent)
    if (visuallyHidden(parent, style)) continue
    const range = document.createRange()
    range.selectNodeContents(node)
    const owner = lineOwner(parent)
    const line = getComputedStyle(owner).lineHeight
    const block = lineEdges(owner, scale)
    for (const rect of range.getClientRects()) {
      if (!rect.height) continue
      boxes.push(lineBox(rect, line === 'normal' ? rect.height : px(line) * scale, block))
    }
  }
  return boxes
}

/** Whether a background image shows: a gradient with a stop that isn't transparent, or an image. */
function paintsImage(image: string): boolean {
  if (image === 'none') return false
  if (!image.includes('gradient(')) return true
  return [...image.matchAll(/(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\([^()]*\)/gu)].some(([color]) => colorAlpha(color) > 0)
}

/**
 * The extents an element paints of its own: its whole box for a fill or a drawing (an icon, an image), else only the
 * edges it draws, so a section ruled off above by a border reaches no lower than that rule.
 */
function paintedExtents(element: Element): Extent[] {
  const {top, bottom, height} = element.getBoundingClientRect()
  if (!height) return []
  const drawing = element instanceof SVGSVGElement || element instanceof HTMLImageElement || element instanceof HTMLCanvasElement
  if (drawing) return [{top, bottom}]
  if (element instanceof SVGElement) return []
  const style = getComputedStyle(element)
  if (colorAlpha(style.backgroundColor) > 0 || paintsImage(style.backgroundImage)) return [{top, bottom}]
  const drawn = (side: 'top' | 'right' | 'bottom' | 'left') =>
    px(style.getPropertyValue(`border-${side}-width`)) > 0 && style.getPropertyValue(`border-${side}-style`) !== 'none'
  if (drawn('left') || drawn('right')) return [{top, bottom}]
  return [
    ...(drawn('top') ? [{top, bottom: top + px(style.borderTopWidth)}] : []),
    ...(drawn('bottom') ? [{top: bottom - px(style.borderBottomWidth), bottom}] : []),
  ]
}

/**
 * The extents a card's descendants paint (`paintedExtents`), outside any drawing and its status footer (`foot`): chips,
 * tints, rules, icons; and the room a row reserves for its status (`statusSelector`), whole, whether it shows one.
 */
function paintedBoxes(card: Element, foot: Element | null): Extent[] {
  return [...card.querySelectorAll('*')].flatMap(element => {
    if (element.parentElement?.closest('svg') || !visible(element) || foot?.contains(element)) return []
    if (visuallyHidden(element, getComputedStyle(element))) return []
    if (!element.matches(statusSelector)) return paintedExtents(element)
    const {top, bottom, height} = element.getBoundingClientRect()
    return height ? [{top, bottom}] : []
  })
}

/** How much taller than its children a row of cards stretched a card, CSS px: free room no child or gap takes. */
function stretchedBy(card: HTMLElement): number {
  const style = getComputedStyle(card)
  const inner = card.clientHeight - px(style.paddingTop) - px(style.paddingBottom)
  const children = [...card.children].filter(child => {
    const own = getComputedStyle(child)
    return own.display !== 'none' && own.position !== 'absolute' && own.position !== 'fixed'
  })
  const taken = children.reduce((sum, child) => {
    const own = getComputedStyle(child)
    return sum + (child instanceof HTMLElement ? child.offsetHeight : 0) + px(own.marginTop) + px(own.marginBottom)
  }, 0)
  const gaps = Math.max(0, children.length - 1) * px(style.rowGap)
  return Math.max(0, inner - taken - gaps)
}

/**
 * Where a card's body ends, in the viewport: its inner bottom edge, or, when a status footer ends it, the top of the
 * footer's band, less the room the footer's `margin-top: auto` took when a row of cards stretched the card.
 */
function bodyEnd(card: HTMLElement, foot: HTMLElement | null, scale: number): number {
  const box = card.getBoundingClientRect()
  if (!foot) return box.bottom - px(getComputedStyle(card).borderBottomWidth) * scale
  const band = foot.querySelector(bandSelector) ?? foot
  return band.getBoundingClientRect().top - px(getComputedStyle(foot).marginTop) * scale
}

/**
 * Each visible kit card's insets, CSS px: from its inner top edge to the top of what it draws first (a line box of
 * text, or a box it paints), and from the bottom of what it draws last to where its body ends (`bodyEnd`: its inner
 * bottom edge, or its status band in a comparison), less any room a row of cards stretched it by, which belongs to the
 * row's alignment, not the card. A card drawn scaled (a fitted canvas) is measured at its own size.
 */
export function cardInsets(): CardInsets[] {
  return [...document.querySelectorAll<HTMLElement>(cardSelector)].flatMap(card => {
    if (!visible(card) || !card.offsetHeight) return []
    const box = card.getBoundingClientRect()
    const scale = box.height / card.offsetHeight
    const foot = card.querySelector<HTMLElement>(footSelector)
    const drawn = [...lineBoxes(card, scale, foot), ...paintedBoxes(card, foot)]
    if (!drawn.length) return []
    const innerTop = box.top + px(getComputedStyle(card).borderTopWidth) * scale
    const top = Math.min(...drawn.map(extent => extent.top))
    const bottom = Math.max(...drawn.map(extent => extent.bottom))
    const round = (value: number) => Math.round(value * cardInsetSteps) / cardInsetSteps
    const below = (bodyEnd(card, foot, scale) - bottom) / scale - (foot ? 0 : stretchedBy(card))
    return [{card: describe(card), top: round((top - innerTop) / scale), bottom: round(below)}]
  })
}
