// How far a kit card's content sits from its top and bottom edges (probe call `cardInsets`).
import type {CardInsets} from '../types.js'
import {cardInsetSteps, uniformLineSlack} from '../constants.js'
import {colorAlpha, describe, visible, visuallyHidden} from './paint.js'

/** The kit's cards (`EntityCard`): flex columns, so each child keeps its own margins and the children stack in order. */
const cardSelector = '.pk-entity-card'
/**
 * A card's status footer, in a comparison (`pk-entity-card-foot`): it ends the card, its band (`data-change-footer`)
 * ruled off below the body, so the body's inset is measured down to the band, not to the card's edge.
 */
const footSelector = ':scope > .pk-entity-card-foot'
const bandSelector = '[data-change-footer]'

const px = (value: string) => Number.parseFloat(value) || 0

/** A vertical extent in the viewport. */
interface Extent {
  top: number
  bottom: number
}

/** The nearest element from `element` up that isn't inline: the block whose lines an inline element's text is set in. */
function blockOf(element: Element): Element {
  for (let owner: Element | null = element; owner; owner = owner.parentElement) {
    if (!getComputedStyle(owner).display.startsWith('inline')) return owner
  }
  return element
}

/**
 * The atomic inline box a block sits in (`inline-flex`, `inline-block`), through inline elements only: a box set on its
 * parent's line, whatever lines it lays out inside.
 */
function atomicAround(block: Element): Element | undefined {
  for (let around = block.parentElement; around; around = around.parentElement) {
    const {display} = getComputedStyle(around)
    if (!display.startsWith('inline')) return undefined
    if (display !== 'inline') return around
  }
  return undefined
}

/**
 * The element whose line boxes a run of text sits in: the nearest that isn't inline, as an inline element (inline code,
 * set to `line-height: 0` so it never grows its line) takes the line its block lays out. A block inside an atomic inline
 * box (a word set whole, `BreakableText`, whose text is a block of the font's own height) sits on the line around that
 * box, which is the one that reaches the card's edge.
 */
function lineOwner(element: Element): Element {
  let owner = blockOf(element)
  for (let atomic = atomicAround(owner); atomic?.parentElement; atomic = atomicAround(owner)) owner = blockOf(atomic.parentElement)
  return owner
}

/**
 * The line box a fragment of text sits in. Where its block's lines are all its line height (its content box a whole
 * number of them), the line is read from the block: the fragment's middle says which, as a glyph's box sits where its
 * font's metrics put it, not centred in its line. Elsewhere (lines of mixed heights, or `line-height: normal`), the
 * fragment's box grown to its line's height, the same either side.
 */
function lineBox(rect: DOMRect, owner: Element, scale: number): Extent {
  const style = getComputedStyle(owner)
  const lineHeight = style.lineHeight === 'normal' ? rect.height : px(style.lineHeight) * scale
  const box = owner.getBoundingClientRect()
  const contentTop = box.top + (px(style.borderTopWidth) + px(style.paddingTop)) * scale
  const contentHeight =
    box.height - (px(style.borderTopWidth) + px(style.paddingTop) + px(style.borderBottomWidth) + px(style.paddingBottom)) * scale
  const lines = Math.round(contentHeight / lineHeight)
  if (style.lineHeight !== 'normal' && lines >= 1 && Math.abs(contentHeight - lines * lineHeight) <= uniformLineSlack * scale) {
    const index = Math.min(lines - 1, Math.max(0, Math.floor((rect.top + rect.height / 2 - contentTop) / lineHeight)))
    return {top: contentTop + index * lineHeight, bottom: contentTop + (index + 1) * lineHeight}
  }
  const leading = (lineHeight - rect.height) / 2
  return {top: rect.top - leading, bottom: rect.bottom + leading}
}

/**
 * The line boxes of a card's visible text, outside its status footer (`foot`): each run's content area grown to its
 * line's height (`scale` times it).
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
    for (const rect of range.getClientRects()) {
      if (rect.height) boxes.push(lineBox(rect, lineOwner(parent), scale))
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
 * tints, rules, icons.
 */
function paintedBoxes(card: Element, foot: Element | null): Extent[] {
  return [...card.querySelectorAll('*')].flatMap(element => {
    if (element.parentElement?.closest('svg') || !visible(element) || foot?.contains(element)) return []
    return visuallyHidden(element, getComputedStyle(element)) ? [] : paintedExtents(element)
  })
}

/** How much taller than its children a row of cards stretched a card, CSS px: free room no child or gap takes. */
function stretchedBy(card: HTMLElement, scale: number): number {
  const style = getComputedStyle(card)
  // Fractional heights: `offsetHeight` and `clientHeight` round, a half pixel off for a 33.5px button.
  const height = (element: Element) => element.getBoundingClientRect().height / scale
  const inner = height(card) - px(style.borderTopWidth) - px(style.borderBottomWidth) - px(style.paddingTop) - px(style.paddingBottom)
  const children = [...card.children].filter(child => {
    const own = getComputedStyle(child)
    return own.display !== 'none' && own.position !== 'absolute' && own.position !== 'fixed'
  })
  const taken = children.reduce((sum, child) => {
    const own = getComputedStyle(child)
    return sum + height(child) + px(own.marginTop) + px(own.marginBottom)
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
    const below = (bodyEnd(card, foot, scale) - bottom) / scale - (foot ? 0 : stretchedBy(card, scale))
    return [{card: describe(card), top: round((top - innerTop) / scale), bottom: round(below)}]
  })
}
