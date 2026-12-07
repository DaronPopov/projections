// The boundaries round cards a route meets: their outlines and headings, and how a route crosses, runs along or
// passes through them.
import {routeCraftLimits} from './limits.js'
import {steps, type Sample, type Sampled} from './samples.js'

/** A box in screen pixels. */
export interface Rect {
  left: number
  top: number
  right: number
  bottom: number
}

/** A boundary round cards: its name, outline and the text it draws of its own. */
export interface Boundary {
  name: string
  outline: Rect
  headings: Rect[]
}

const rectOf = ({left, top, right, bottom}: DOMRect): Rect => ({left, top, right, bottom})

/** Whether a point is inside a box grown by `pad`. */
export const within = (rect: Rect, {x, y}: {x: number; y: number}, pad = 0): boolean =>
  x > rect.left - pad && x < rect.right + pad && y > rect.top - pad && y < rect.bottom + pad

/** A boundary's outline: its drawn surface (`node-surface`, or its own or first rect), or its box. */
function outlineOf(element: Element): Rect {
  const surface = element.matches('rect')
    ? element
    : (element.querySelector(':scope > rect.node-surface, :scope > rect, :scope > .graph-block-tray') ?? element)
  return rectOf(surface.getBoundingClientRect())
}

/**
 * Text a boundary draws of its own (its heading, a footer of its own): not inside a card, band or status inside it.
 * An element marked `data-projections-heading` inside it counts whatever it holds.
 */
function headingsOf(element: Element): Rect[] {
  const found: Rect[] = []
  for (const candidate of element.querySelectorAll('text, [data-projections-heading], span, div, p, h1, h2, h3, h4, h5, h6, strong')) {
    const marked = candidate.hasAttribute('data-projections-heading')
    if (!marked && candidate.closest('[data-projections-surface]') !== element) continue
    const own = [...candidate.childNodes].some(node => node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').trim() !== '')
    if (!marked && !own && candidate.tagName.toLowerCase() !== 'text') continue
    if (candidate.parentElement?.closest('text')) continue
    const box = candidate.getBoundingClientRect()
    if (box.width > 0 && box.height > 0) found.push(rectOf(box))
  }
  return found
}

/** A drawn boundary (`data-projections-surface="group"`), when it has an outline. */
export function boundaryOf(element: Element): Boundary | undefined {
  const outline = outlineOf(element)
  if (outline.right - outline.left <= 1 || outline.bottom - outline.top <= 1) return undefined
  const name =
    element.getAttribute('data-entity-id') ?? element.getAttribute('data-graph-block') ?? element.getAttribute('aria-label') ?? 'a boundary'
  return {name, outline, headings: headingsOf(element)}
}

/** Where the route crosses an outline: whether right behind its end, and whether at a corner. */
export function crossings({points, total, scale}: Sampled, outline: Rect): {crowded: boolean; corner: boolean} {
  let crowded = false,
    corner = false
  const corners = [
    [outline.left, outline.top],
    [outline.right, outline.top],
    [outline.left, outline.bottom],
    [outline.right, outline.bottom],
  ] as const
  for (const [a, b] of steps(points)) {
    if (within(outline, a) === within(outline, b)) continue
    const x = (a.x + b.x) / 2,
      y = (a.y + b.y) / 2
    if (total - b.along < routeCraftLimits.headRoom) crowded = true
    if (corners.some(([cx, cy]) => Math.hypot(x - cx, y - cy) < routeCraftLimits.corner * scale)) corner = true
  }
  return {crowded, corner}
}

/** Whether a step runs along a side of the outline, within `gutter` of it. */
function alongSide(a: Sample, b: Sample, outline: Rect, gutter: number): boolean {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    d = Math.hypot(dx, dy)
  if (d === 0) return false
  const near = (value: number, sides: readonly [number, number]) => sides.some(side => Math.abs(value - side) < gutter)
  if (Math.abs(dy) / d < 0.4) return b.x > outline.left && b.x < outline.right && near(b.y, [outline.top, outline.bottom])
  if (Math.abs(dx) / d < 0.4) return b.y > outline.top && b.y < outline.bottom && near(b.x, [outline.left, outline.right])
  return false
}

/** The longest run of the route along a side of the outline, in drawing units. */
export function longestAlong({points, scale}: Sampled, outline: Rect): number {
  let run = 0,
    longest = 0
  for (const [a, b] of steps(points)) {
    run = alongSide(a, b, outline, routeCraftLimits.gutter * scale) ? run + Math.hypot(b.x - a.x, b.y - a.y) / scale : 0
    longest = Math.max(longest, run)
  }
  return longest
}

/** Whether the route passes through the outline, holding neither of its ends, for more than `inside`. */
export function passesThrough({points, scale, step}: Sampled, outline: Rect): boolean {
  const [start, end] = [points[0], points.at(-1)]
  if (!start || !end || within(outline, start) || within(outline, end)) return false
  const pad = routeCraftLimits.inside * scale
  const inner = {left: outline.left + pad, top: outline.top + pad, right: outline.right - pad, bottom: outline.bottom - pad}
  return points.filter(point => within(inner, point)).length * step > routeCraftLimits.inside
}

/** Whether the route crosses any of the boundary's headings. */
export function crossesHeading({points, scale}: Sampled, {headings}: Boundary): boolean {
  return headings.some(heading => points.some(point => within(heading, point, scale)))
}
