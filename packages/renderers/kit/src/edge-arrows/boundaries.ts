// Boundaries round cards (a module's dotted outline, a region of a board) as routes see them: outlines to cross only
// to enter or leave, square to them and away from their corners, never to run along, and headings never to cross.
import {arrowHeadReach} from '../arrowhead.js'
import type {ArrowBox, Point} from '../edge-arrows.js'

/**
 * A boundary round cards that routes respect (see `routeBoxEdge`'s `boundaries`): its outline's box, in drawing
 * units, and the box of its heading, the text it draws of its own, which no route crosses.
 */
export interface ArrowBoundary extends ArrowBox {
  /** Its heading's box, in the same units: no route crosses it. */
  heading?: ArrowBox | undefined
}

/** How far routes keep off a boundary's outline, except where they cross it, and off its heading. */
export const boundaryGutter = 12

/**
 * The padding a boundary keeps round its cards, on the sides routes enter by: room for an arrowhead, its straight
 * lead-in (`arrowHeadReach`) and `boundaryGutter` between the outline a route crosses and the head.
 */
export const boundaryPadding = Math.ceil(arrowHeadReach + boundaryGutter)

/** How near a corner of a boundary's outline no route crosses it: its rounded corner and a gutter. */
export const boundaryCornerClearance = 2 * boundaryGutter

/** How far a sampled route may run within `boundaryGutter` of an outline, along it, before it counts as running along it. */
const alongLimit = 2 * boundaryGutter

/**
 * The boundary round `members` (see `ArrowBoundary`): `padding` (`boundaryPadding` by default) round their boxes,
 * and room above them for a heading `heading.height` tall, set in by `heading.inset` (16 by default) from the
 * boundary's left and top, `heading.width` wide; its box is the heading's. Undefined for no members.
 */
export function boundaryAround(
  members: readonly ArrowBox[],
  {padding = boundaryPadding, heading}: {padding?: number; heading?: {width: number; height: number; inset?: number}} = {},
): ArrowBoundary | undefined {
  if (!members.length) return undefined
  const inset = heading?.inset ?? 16
  const above = heading ? Math.max(padding, inset + heading.height + boundaryGutter + padding) : padding
  const left = Math.min(...members.map(box => box.x)) - padding
  const top = Math.min(...members.map(box => box.y)) - above
  const right = Math.max(...members.map(box => box.x + box.width)) + padding
  const bottom = Math.max(...members.map(box => box.y + box.height)) + padding
  return {
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
    ...(heading ? {heading: {x: left + inset, y: top + inset, width: heading.width, height: heading.height}} : {}),
  }
}

/** Whether a box holds a point, with `pad` round it (negative to shrink it). */
export const holds = (box: ArrowBox, point: Point, pad = 0): boolean =>
  point.x > box.x - pad && point.x < box.x + box.width + pad && point.y > box.y - pad && point.y < box.y + box.height + pad

/** The boundaries holding a box: those its middle is inside. */
export function holding(boundaries: readonly ArrowBoundary[], box: ArrowBox): Set<ArrowBoundary> {
  const middle = {x: box.x + box.width / 2, y: box.y + box.height / 2}
  return new Set(boundaries.filter(boundary => holds(boundary, middle)))
}

/** The sides of a boundary's outline, each a line (`at`, horizontal or vertical) over `low` to `high`. */
function sides(boundary: ArrowBox): {horizontal: boolean; at: number; low: number; high: number}[] {
  const {x, y, width, height} = boundary
  return [
    {horizontal: true, at: y, low: x, high: x + width},
    {horizontal: true, at: y + height, low: x, high: x + width},
    {horizontal: false, at: x, low: y, high: y + height},
    {horizontal: false, at: x + width, low: y, high: y + height},
  ]
}

/** Whether a stretch from `a` to `b` runs along one of the boundary's sides, within `boundaryGutter` of it. */
function runsAlong(a: Point, b: Point, boundary: ArrowBox): boolean {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    d = Math.hypot(dx, dy)
  if (d === 0) return false
  return sides(boundary).some(side => {
    const parallel = side.horizontal ? Math.abs(dy) / d < 0.4 : Math.abs(dx) / d < 0.4
    const [onto, across] = side.horizontal ? [b.x, b.y] : [b.y, b.x]
    return parallel && onto > side.low && onto < side.high && Math.abs(across - side.at) < boundaryGutter
  })
}

/** Whether a point where a route crosses a boundary's outline is near one of its corners. */
function nearCorner(point: Point, boundary: ArrowBox): boolean {
  const xs = [boundary.x, boundary.x + boundary.width],
    ys = [boundary.y, boundary.y + boundary.height]
  return xs.some(x => ys.some(y => Math.hypot(point.x - x, point.y - y) < boundaryCornerClearance))
}

/**
 * Whether a route, sampled every few units along it (`samples`), keeps to the boundaries: it crosses no heading,
 * passes through no boundary but those holding its ends (`own`), crosses outlines away from their corners and never
 * runs along one.
 */
export function respectsBoundaries(
  samples: readonly Point[],
  boundaries: readonly ArrowBoundary[],
  own: ReadonlySet<ArrowBoundary>,
): boolean {
  if (!boundaries.length || samples.length < 2) return true
  let left = Infinity,
    right = -Infinity,
    top = Infinity,
    bottom = -Infinity
  for (const {x, y} of samples) {
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.min(top, y)
    bottom = Math.max(bottom, y)
  }
  for (const boundary of boundaries) {
    const pad = boundaryGutter + 1
    if (boundary.x - pad > right || boundary.x + boundary.width + pad < left) continue
    if (boundary.y - pad > bottom || boundary.y + boundary.height + pad < top) continue
    if (!respects(samples, boundary, own.has(boundary))) return false
  }
  return true
}

/** One boundary's part of `respectsBoundaries`. */
function respects(samples: readonly Point[], boundary: ArrowBoundary, own: boolean): boolean {
  const {heading} = boundary
  if (heading && samples.some(point => holds(heading, point, boundaryGutter / 2))) return false
  if (!own && samples.some(point => holds(boundary, point, -1))) return false
  let run = 0
  for (let index = 1; index < samples.length; index++) {
    const a = samples[index - 1]!,
      b = samples[index]!
    if (holds(boundary, a) !== holds(boundary, b) && nearCorner({x: (a.x + b.x) / 2, y: (a.y + b.y) / 2}, boundary)) return false
    run = runsAlong(a, b, boundary) ? run + Math.hypot(b.x - a.x, b.y - a.y) : 0
    if (run > alongLimit) return false
  }
  return true
}

/**
 * Where along an axis a route's runs across it may lie between `low` and `high` (along the axis) and `from` and `to`
 * (across it), clear of the boundaries' outlines across the axis and their headings: the stretches left open, in order.
 */
export function openAlong(
  boundaries: readonly ArrowBoundary[],
  axis: 'x' | 'y',
  [low, high]: readonly [number, number],
  [from, to]: readonly [number, number],
): [number, number][] {
  const blocked: [number, number][] = []
  const span = (box: ArrowBox) => (axis === 'y' ? [box.x, box.x + box.width] : [box.y, box.y + box.height])
  const along = (box: ArrowBox) => (axis === 'y' ? [box.y, box.y + box.height] : [box.x, box.x + box.width])
  for (const boundary of boundaries) {
    const [a, b] = span(boundary)
    if (b! < Math.min(from, to) || a! > Math.max(from, to)) continue
    for (const at of along(boundary)) blocked.push([at! - boundaryGutter, at! + boundaryGutter])
    const heading = boundary.heading
    if (heading) {
      const [h0, h1] = span(heading)
      if (!(h1! + boundaryGutter < Math.min(from, to) || h0! - boundaryGutter > Math.max(from, to))) {
        const [n, f] = along(heading)
        blocked.push([n! - boundaryGutter, f! + boundaryGutter])
      }
    }
  }
  blocked.sort((a, b) => a[0] - b[0])
  const open: [number, number][] = []
  let cursor = low
  for (const [near, far] of blocked) {
    if (near > cursor) open.push([cursor, Math.min(near, high)])
    cursor = Math.max(cursor, far)
    if (cursor >= high) break
  }
  if (high > cursor) open.push([cursor, high])
  return open.filter(([a, b]) => b > a)
}
