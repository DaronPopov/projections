// What frames the stage: edges drawn along both sides of the frame, scrollers inside the document, and what a revealed
// item shows of itself (probe calls `stageFrame`, `revealTarget`, `scrollToEnd` and `revealed`).
import type {RevealedItem, RevealTarget, StageFrameMeasurement} from '../types.js'
import {frameSlack, stagePaddingFallback} from '../constants.js'
import {colorAlpha, describe, visible} from './paint.js'
import {spreads} from './rings/edges.js'

/** The stage padding this document resolves: the host's `stage-inset` (else the kit's default), and the top it overlays. */
function stagePadding(): {side: number; top: number} {
  const tokens = getComputedStyle(document.documentElement)
  const inset = Number.parseFloat(tokens.getPropertyValue('--projections-stage-inset'))
  const overlaid = Number.parseFloat(tokens.getPropertyValue('--projections-stage-inset-top'))
  const side = Number.isFinite(inset) && inset >= 0 ? inset : stagePaddingFallback
  return {side, top: Math.max(side, Number.isFinite(overlaid) ? overlaid : 0)}
}

/** Whether a border side is painted: a width, a drawn style and a color that shows. */
function borderShows(style: CSSStyleDeclaration, side: 'left' | 'right'): boolean {
  const width = Number.parseFloat(style.getPropertyValue(`border-${side}-width`))
  const line = style.getPropertyValue(`border-${side}-style`)
  return width > 0 && line !== 'none' && line !== 'hidden' && colorAlpha(style.getPropertyValue(`border-${side}-color`)) > 0
}

/** How far an outline reaches outside its element's box (negative when drawn inside it), or `undefined` with none. */
function outlineReach(style: CSSStyleDeclaration): number | undefined {
  const width = Number.parseFloat(style.outlineWidth)
  if (style.outlineStyle === 'none' || !(width > 0) || colorAlpha(style.outlineColor) <= 0) return undefined
  return Number.parseFloat(style.outlineOffset) + width
}

/**
 * The edge an element draws along both of its sides, as the horizontal span from the outside of its left edge to the
 * outside of its right one, or `undefined` when it draws none. Every edge it paints counts, and the outermost decides:
 * a border on both sides draws on its box; an outline where its offset puts it (inside the box at a negative offset);
 * a solid spread shadow (a ring) inside the box or as far out as it spreads. A blurred shadow is elevation, not an edge.
 */
function sideEdges(style: CSSStyleDeclaration, box: DOMRect): {left: number; right: number; by: string} | undefined {
  const reaches: [by: string, outside: number][] = []
  if (borderShows(style, 'left') && borderShows(style, 'right')) reaches.push(['border', 0])
  const outline = outlineReach(style)
  if (outline !== undefined) reaches.push(['outline', Math.max(0, outline)])
  const shadow = spreads(style.boxShadow)
  if (shadow.inner > 0 || shadow.outer > 0) reaches.push(['box shadow', shadow.outer])
  if (!reaches.length) return undefined
  const outside = Math.max(...reaches.map(([, reach]) => reach))
  return {left: box.left - outside, right: box.right + outside, by: reaches.map(([by]) => by).join(' and ')}
}

/**
 * Whether an element scrolls as the document: the root, whose overflow is the viewport's, or the body while the root's
 * overflow is visible, so the body's is the viewport's too. A body that scrolls under a root with an overflow of its
 * own owns a scrollport inside the document's.
 */
function scrollsAsDocument(element: Element): boolean {
  if (element === document.documentElement || element === document.scrollingElement) return true
  if (element !== document.body) return false
  const root = getComputedStyle(document.documentElement)
  return root.overflowX === 'visible' && root.overflowY === 'visible'
}

/** Whether an element is, or is inside, a zoomable canvas: it pans in its own scroller, as the stage-overflow check allows. */
const inZoomCanvas = (element: Element) => element.closest('[data-zoom]') !== null

/**
 * What frames this document's stage:
 * - `framing`: every visible element that draws an edge (a border, outline or box shadow) along both sides of the
 *   frame, closer to them than the stage padding: a box around the whole stage, inside the host's frame;
 * - `scrollers`: every visible element other than the document that scrolls vertically (its content taller than its
 *   box, under `overflow: auto` or `scroll`), outside a zoomable canvas: a scroller nested in the stage's own, the
 *   document.
 */
export function stageFrame(): StageFrameMeasurement {
  const {side} = stagePadding()
  const width = document.documentElement.clientWidth
  const reach = side - frameSlack
  const framing: string[] = []
  const scrollers: string[] = []
  for (const element of [document.documentElement, ...document.documentElement.querySelectorAll('*')]) {
    if (element instanceof SVGElement && !(element instanceof SVGSVGElement)) continue
    if (element !== document.documentElement && !visible(element)) continue
    const style = getComputedStyle(element)
    const box = element.getBoundingClientRect()
    const edges = sideEdges(style, box)
    if (edges && edges.left < reach && edges.right > width - reach && !element.parentElement?.closest('[data-zoom]')) {
      framing.push(
        `${describe(element)} (its ${edges.by}, ${Math.round(edges.left)}px and ${Math.round(width - edges.right)}px from the frame's sides)`,
      )
    }
    const scrolls = style.overflowY === 'auto' || style.overflowY === 'scroll'
    if (!scrollsAsDocument(element) && scrolls && element.scrollHeight > element.clientHeight + frameSlack && !inZoomCanvas(element)) {
      scrollers.push(`${describe(element)} (${element.clientHeight}px tall, scrolling ${element.scrollHeight}px)`)
    }
  }
  return {framing, scrollers}
}

/** The outermost entity elements (units): an entity element not inside another, or one marked `data-projections-unit`. */
function units(): Element[] {
  return [...document.querySelectorAll('[data-entity-id]')].filter(
    element => element.hasAttribute('data-projections-unit') || !element.parentElement?.closest('[data-entity-id]'),
  )
}

/**
 * The unit the check selects (probe call `revealTarget`): the tallest visible one, by its ID, and whether it is taller
 * than the frame shows below its top padding, so revealing it must show its start; `null` when no unit shows. In a
 * zoomable canvas items are revealed inside it, so none counts as tall there.
 */
export function revealTarget(): RevealTarget | null {
  const zoomed = document.querySelector('[data-zoom]') !== null
  const room = innerHeight - stagePadding().top
  let tallest: {id: string; height: number} | null = null
  for (const element of units()) {
    if (!visible(element)) continue
    const {height} = element.getBoundingClientRect()
    const id = element.getAttribute('data-entity-id')
    if (id !== null && height > (tallest?.height ?? 0)) tallest = {id, height}
  }
  return tallest ? {id: tallest.id, tall: !zoomed && tallest.height > room} : null
}

/** Scrolls the document to its end, so an item above it is out of view until revealed. */
export function scrollToEnd(): void {
  const scroller = document.scrollingElement
  if (scroller) scroller.scrollTop = scroller.scrollHeight
}

/** Where an item's first element starts in the frame, with the top the stage pads, once the host has revealed it. */
export function revealed(id: string): RevealedItem {
  const element = document.querySelector(`[data-entity-id="${CSS.escape(id)}"]`)
  return {top: element ? Math.round(element.getBoundingClientRect().top) : null, allowance: stagePadding().top}
}
