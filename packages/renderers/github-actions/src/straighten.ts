// Arrows a card can run straight along: the layered layout balances whole layers, which can leave a card's only arrow
// jogging for no reason.
import {compareIds, lineSpline, sampleSpline, type GraphLayout, type LayoutEdge, type Point} from '@githubnext/projections-renderer-kit'
import type {Size} from './stage.js'
import type {Orientation} from './direction.js'
import {slideClearance, routeClearance, shaftClearance, endReach, pixelTolerance} from './constants.js'

interface Box {
  left: number
  right: number
  top: number
  bottom: number
}

const boxAt = (point: Point, size: Size, pad = 0): Box => ({
  left: point.x - size.width / 2 - pad,
  right: point.x + size.width / 2 + pad,
  top: point.y - size.height / 2 - pad,
  bottom: point.y + size.height / 2 + pad,
})
/** A route's end at a card it reaches: its start when the card is where it starts, else its end. */
const endAt = (route: Point[], edge: LayoutEdge, card: string) => (edge.from === card ? route[0] : route.at(-1))

/** Points of a route, less those within `endReach` of any of `ends`: where it meets another arrow at a card. */
const awayFrom = (route: Point[], ends: readonly Point[]) =>
  sampleSpline(route).filter(point => ends.every(end => Math.hypot(point.x - end.x, point.y - end.y) > endReach))

/**
 * Whether a straightened arrow crosses or runs along another arrow. Only where both reach the same card may they come
 * together, near that card: arrows into one card arrive at its edge side by side.
 */
function meets(line: Point[], edge: LayoutEdge, routes: ReadonlyMap<string, Point[]>, edges: ReadonlyMap<string, LayoutEdge>) {
  for (const [id, route] of routes) {
    const other = edges.get(id)
    if (id === edge.id || !other) continue
    const shared = [edge.from, edge.to].filter(card => card === other.from || card === other.to)
    const mine = shared.flatMap(card => endAt(line, edge, card) ?? [])
    const theirs = shared.flatMap(card => endAt(route, other, card) ?? [])
    const shaft = awayFrom(line, mine)
    const near = awayFrom(route, theirs).some(point =>
      shaft.some(sample => Math.hypot(point.x - sample.x, point.y - sample.y) < shaftClearance),
    )
    if (near) return true
  }
  return false
}

const inside = (point: Point, box: Box) => point.x > box.left && point.x < box.right && point.y > box.top && point.y < box.bottom

/**
 * Whether a card can slide to `to` with its arrow drawn as `line`: clear of its column's cards, of every other arrow,
 * and the new arrow clear of every card but its two ends.
 */
function clear(
  layout: {points: ReadonlyMap<string, Point>; routes: ReadonlyMap<string, Point[]>},
  sizes: ReadonlyMap<string, Size>,
  edges: ReadonlyMap<string, LayoutEdge>,
  card: {id: string; to: Point; size: Size; edge: LayoutEdge; line: Point[]},
): boolean {
  const slid = boxAt(card.to, card.size)
  const crowded = [...layout.points].some(([id, point]) => {
    const size = sizes.get(id)
    if (id === card.id || !size) return false
    const other = boxAt(point, size)
    const column = other.left < slid.right && other.right > slid.left
    return column && other.top < slid.bottom + slideClearance && other.bottom > slid.top - slideClearance
  })
  if (crowded) return false
  const padded = boxAt(card.to, card.size, routeClearance)
  for (const [id, route] of layout.routes) {
    if (id !== card.edge.id && sampleSpline(route).some(point => inside(point, padded))) return false
  }
  const line = sampleSpline(card.line)
  const through = [...layout.points].some(([id, point]) => {
    const size = sizes.get(id)
    if (id === card.edge.from || id === card.edge.to || !size) return false
    return line.some(sample => inside(sample, boxAt(point, size)))
  })
  if (through) return false
  // The new arrow crosses or runs along no other: one drawn over another would hide its hue in the diff.
  return !meets(card.line, card.edge, layout.routes, edges)
}

const flip = (point: Point): Point => ({x: point.y, y: point.x})
const transposedPoints = (points: ReadonlyMap<string, Point>) => new Map([...points].map(([id, point]) => [id, flip(point)]))
const transposedRoutes = (routes: ReadonlyMap<string, Point[]>) => new Map([...routes].map(([id, route]) => [id, route.map(flip)]))

/** Sizes with width and height swapped: a top-to-bottom layout's cards as a left-to-right one sees them. */
export const transposedSizes = (sizes: ReadonlyMap<string, Size>) =>
  new Map([...sizes].map(([id, size]) => [id, {width: size.height, height: size.width}]))

/** A layout with its axes swapped (its points, routes and extent): a top-to-bottom layout as a left-to-right one. */
export function transposed<T extends Pick<GraphLayout, 'points' | 'routes' | 'width' | 'height'>>(layout: T): T {
  return {
    ...layout,
    points: transposedPoints(layout.points),
    routes: transposedRoutes(layout.routes),
    width: layout.height,
    height: layout.width,
  }
}

/** `straighten` for a layout laid out left to right: each lone arrow's card slid up or down its column. */
function straightenAcross(layout: GraphLayout, edges: readonly LayoutEdge[], sizes: ReadonlyMap<string, Size>): GraphLayout {
  const degree = new Map<string, number>()
  for (const edge of edges) for (const id of [edge.from, edge.to]) degree.set(id, (degree.get(id) ?? 0) + 1)
  const points = new Map(layout.points)
  const routes = new Map(layout.routes)
  const byId = new Map(edges.map(edge => [edge.id, edge]))
  // From the left of the drawing across, so a card slid into line is where the cards after it line up with; edges
  // starting in one column by ID, so the result doesn't depend on the order the relationships came in.
  const left = (edge: LayoutEdge) => layout.points.get(edge.from)?.x ?? 0
  const order = (a: LayoutEdge, b: LayoutEdge) => left(a) - left(b) || compareIds(a.id, b.id)
  for (const edge of edges.toSorted(order)) {
    if (layout.shared.has(edge.id)) continue
    const route = routes.get(edge.id)
    const start = route?.[0],
      end = route?.at(-1)
    if (!start || !end || start === end) continue
    // Slide whichever end has only this arrow: the start's first, as it comes first.
    const loneEnd = () => {
      if (degree.get(edge.from) === 1) return edge.from
      return degree.get(edge.to) === 1 ? edge.to : undefined
    }
    const lone = loneEnd()
    if (lone === undefined) continue
    const shift = lone === edge.from ? end.y - start.y : start.y - end.y
    if (Math.abs(shift) < pixelTolerance) continue
    const point = points.get(lone),
      size = sizes.get(lone)
    if (!point || !size) continue
    const to = {x: point.x, y: point.y + shift}
    const box = boxAt(to, size)
    if (box.top < 0 || box.bottom > layout.height) continue
    const line = lineSpline(
      lone === edge.from ? {x: start.x, y: start.y + shift} : start,
      lone === edge.to ? {x: end.x, y: end.y + shift} : end,
    )
    if (!clear({points, routes}, sizes, byId, {id: lone, to, size, edge, line})) continue
    points.set(lone, to)
    routes.set(edge.id, line)
  }
  return {...layout, points, routes}
}

/**
 * The layout with each card that has a single arrow (the triggers card, or a job one other job needs and nothing else)
 * slid across its layer into line with the card at that arrow's other end, so the arrow runs straight (up or down a
 * column of a layout of `orientation` `'horizontal'`, left to right, or along a row of one of `'vertical'`), wherever
 * the card still clears its neighbours in its layer and every other arrow, its new arrow crosses no other card or arrow,
 * and it stays inside the drawing. The layered layout places cards to balance whole layers, which can leave such an
 * arrow jogging for no reason. The layout is shared, so this returns a copy.
 */
export function straighten(
  layout: GraphLayout,
  edges: readonly LayoutEdge[],
  sizes: ReadonlyMap<string, Size>,
  orientation: Orientation = 'horizontal',
): GraphLayout {
  if (orientation === 'horizontal') return straightenAcross(layout, edges, sizes)
  // Top to bottom is left to right with its axes swapped.
  const across = straightenAcross(transposed(layout), edges, transposedSizes(sizes))
  return {...layout, points: transposedPoints(across.points), routes: transposedRoutes(across.routes)}
}
