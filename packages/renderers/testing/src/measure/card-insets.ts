// How far a kit card's content sits from its top and bottom edges (probe call `cardInsets`).
import type {CardInsets} from '../types.js'
import {cardInsetSteps, lineEdgeReach, uniformLineSlack} from '../constants.js'
import {colorAlpha, describe, visible, visuallyHidden} from './paint.js'

/** The kit's cards (`EntityCard`): flex columns, so each child keeps its own margins and the children stack in order. */
const cardSelector = '.pk-entity-card'
/**
 * A card's status footer, in a comparison (`pk-entity-card-foot`): it ends the card, its band (`data-change-footer`)
 * ruled off below the body, so the body's inset is measured down to the band, not to the card's edge.
 */
const footSelector = ':scope > .pk-entity-card-foot'
/**
 * The kit's change status, marked `data-change-footer`: a card footer's band, and the room a row reserves for its own
 * status in the card's body (`ChangeStatus`, `ChangeGlyph`), drawn or not. An unchanged row's status draws nothing, but
 * its room is the row's, as the card's own band is the card's (`bodyEnd`): where it wraps onto a line of its own after
 * the row's text, it is still what ends the row, not blank at the card's foot.
 */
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

/** Whether an element trims its text box to its text (`text-box`, as the kit's `pk-label` trims to the capitals). */
function trimsText(style: CSSStyleDeclaration): boolean {
  const trim = style.getPropertyValue('text-box-trim')
  return trim !== '' && trim !== 'none'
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

/** Whether `value` lies from `low` to `high`, give or take `uniformLineSlack`. */
const within = (value: number, low: number, high: number) => value >= low - uniformLineSlack && value <= high + uniformLineSlack

/**
 * The line box a fragment of text sits in, in its block (`lineOwner`), whose lines are `lineHeight` tall.
 *
 * Where the block's lines are all its line height (the box it lays them out in, `lineEdges`, a whole number of them),
 * the line is read from the block: the fragment's middle says which, as a glyph's box sits where its font's metrics put
 * it, not centred in its line.
 *
 * Elsewhere (lines of mixed heights, as code set in a monospace face whose ascent is taller than its descent in
 * proportion to the words' makes them, or `line-height: normal`), a first or last line ends at the block's edge: a line
 * box reaches past its runs by less than a line height (by its half-leading, or as far as a taller run on it reaches),
 * and a run reaches past a trimmed line (a label's) by no more than its own height, so where the block's edge lies
 * between a line height above the fragment's top and its bottom, or between its top and a line height below its
 * bottom, the fragment is on that line, and the edge is the line's if it is within half a line height (`lineEdgeReach`)
 * of where the line's box would end grown about the fragment: a block held taller than its line (a `min-height`) keeps
 * its blank foot. Anywhere else, the fragment's box grown to its line's height, the same either side.
 */
function lineBox(rect: DOMRect, owner: Element, scale: number): Extent {
  const style = getComputedStyle(owner)
  const lineHeight = style.lineHeight === 'normal' ? rect.height : px(style.lineHeight) * scale
  const block = lineEdges(owner, scale)
  const height = block.bottom - block.top
  const lines = Math.round(height / lineHeight)
  if (style.lineHeight !== 'normal' && lines >= 1 && Math.abs(height - lines * lineHeight) <= uniformLineSlack * scale) {
    const index = Math.min(lines - 1, Math.max(0, Math.floor((rect.top + rect.height / 2 - block.top) / lineHeight)))
    return {top: block.top + index * lineHeight, bottom: block.top + (index + 1) * lineHeight}
  }
  const leading = (lineHeight - rect.height) / 2
  const grown = {top: rect.top - leading, bottom: rect.bottom + leading}
  const reach = lineHeight * lineEdgeReach
  const top = within(block.top, rect.top - lineHeight, rect.bottom) && Math.abs(block.top - grown.top) <= reach
  const bottom = within(block.bottom, rect.top, rect.bottom + lineHeight) && Math.abs(block.bottom - grown.bottom) <= reach
  return {top: top ? block.top : grown.top, bottom: bottom ? block.bottom : grown.bottom}
}

/**
 * The line boxes of a card's visible text, outside its status footer (`foot`): each run's line box (`lineBox`).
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
    for (const rect of range.getClientRects()) {
      if (rect.height) boxes.push(lineBox(rect, owner, scale))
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
 * tints, rules, icons; and the room a row reserves for its status (`bandSelector`), whole, whether it shows one.
 */
function paintedBoxes(card: Element, foot: Element | null): Extent[] {
  return [...card.querySelectorAll('*')].flatMap(element => {
    if (element.parentElement?.closest('svg') || !visible(element) || foot?.contains(element)) return []
    if (visuallyHidden(element, getComputedStyle(element))) return []
    if (!element.matches(bandSelector)) return paintedExtents(element)
    const {top, bottom, height} = element.getBoundingClientRect()
    return height ? [{top, bottom}] : []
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
