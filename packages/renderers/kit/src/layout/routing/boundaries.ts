// The boundaries round cards as the layout's routes keep to them: outlines a route crosses only to leave its source's
// boundaries or enter its target's, square to them, away from their corners and never running along them, and headings
// it never crosses (see `respectsBoundaries`). A route that doesn't is drawn on the grid of cards and boundaries.
import {arrowHeadReach} from '../../arrowhead.js'
import type {ArrowBox, Point} from '../../edge-arrows.js'
import {boundaryGutter, holding, respectsBoundaries, type ArrowBoundary} from '../../edge-arrows/boundaries.js'
import {boundaryGaps} from '../../edge-arrows/gaps.js'
import {routeAroundCards} from '../../edge-arrows/grid.js'
import {orthogonalSpline} from '../../routes/orthogonal.js'
import {sampleSpline, type Spline} from '../../splines.js'
import {boundaryHeadingInset} from '../../edge-arrows/constants.js'
import {
  boundaryHeadingHeight,
  boundaryHeadingTop,
  boundarySampleSpacing,
  entryInset,
  hubPortSpacing,
  routeTolerance,
} from '../../constants.js'
import type {LayoutNode} from '../model.js'

/** The boundaries a layout's routes keep to: each by ID, as a top-left box with its heading's box. */
export type RouteBoundaries = ReadonlyMap<string, ArrowBoundary>

/**
 * Each boundary of a layout (`groups`, by ID, centred at `points` and sized by `sizes`) as routes see it: its outline,
 * and its heading's box where `GroupNode` draws it, set in `boundaryHeadingInset` from its left, `boundaryHeadingTop`
 * down from its top, as wide as its node's `heading` and never wider than the outline holds. A boundary whose node
 * gives no heading width has none: routes keep only to its outline.
 */
export function layoutBoundaries(
  groups: ReadonlyMap<string, readonly string[]>,
  points: ReadonlyMap<string, Point>,
  sizes: ReadonlyMap<string, {width: number; height: number}>,
  nodes: readonly LayoutNode[],
): RouteBoundaries {
  const byId = new Map(nodes.map(node => [node.id, node]))
  const result = new Map<string, ArrowBoundary>()
  for (const id of groups.keys()) {
    const point = points.get(id),
      size = sizes.get(id)
    if (!point || !size) continue
    const x = point.x - size.width / 2,
      y = point.y - size.height / 2
    const heading = byId.get(id)?.heading
    const width = heading === undefined ? undefined : Math.max(0, Math.min(size.width - 2 * boundaryHeadingInset, heading))
    result.set(id, {
      x,
      y,
      width: size.width,
      height: size.height,
      ...(width !== undefined && width > 0
        ? {heading: {x: x + boundaryHeadingInset, y: y + boundaryHeadingTop, width, height: boundaryHeadingHeight}}
        : {}),
    })
  }
  return result
}

/** A route's own boundaries: those holding either of its relationship's ends, and either end that is a boundary itself. */
export function ownBoundaries(boundaries: RouteBoundaries, ends: readonly ArrowBox[], endIds: readonly string[]): Set<ArrowBoundary> {
  const list = [...boundaries.values()]
  const own = new Set<ArrowBoundary>()
  for (const end of ends) for (const boundary of holding(list, end)) own.add(boundary)
  for (const id of endIds) {
    const boundary = boundaries.get(id)
    if (boundary) own.add(boundary)
  }
  return own
}

/** Whether a route keeps to the boundaries (see `respectsBoundaries`), its own being `own`. */
export function keepsTo(route: Spline, boundaries: readonly ArrowBoundary[], own: ReadonlySet<ArrowBoundary>): boolean {
  return respectsBoundaries(sampleSpline(route, boundarySampleSpacing), boundaries, own)
}

/**
 * A route from `start` to `end` round `cards` that keeps to `boundaries`, leaving along `leaving` and arriving into the
 * face at `end` that looks out along `facing`: the cheapest course on the grid the cards' and boundaries' edges make
 * (see `routeAroundCards`), down the middle of the gaps between boundaries where it can, drawn as every route is
 * (`orthogonalSpline`) and ending with the arrowhead's lead-in when `lead`. Undefined when no course keeps to them.
 */
export function boundaryRoute(
  start: Point,
  end: Point,
  {leaving, facing}: {leaving: Point; facing: Point},
  cards: ArrowBox[],
  boundaries: readonly ArrowBoundary[],
  own: ReadonlySet<ArrowBoundary>,
  lead: boolean,
): Spline | undefined {
  const centring = {gaps: boundaryGaps(boundaries), lanes: new Map<string, number>()}
  const course =
    routeAroundCards(start, end, leaving, facing, cards, boundaries, own, centring) ??
    routeAroundCards(start, end, leaving, facing, cards, boundaries, own)
  if (!course) return undefined
  const route = orthogonalSpline(course, {lead: lead ? arrowHeadReach : 0})
  return keepsTo(route, boundaries, own) ? route : undefined
}

/** The unit direction from `a` to `b`, or undefined where they meet. */
function unit(a: Point, b: Point): Point | undefined {
  const length = Math.hypot(b.x - a.x, b.y - a.y)
  return length > routeTolerance ? {x: (b.x - a.x) / length, y: (b.y - a.y) / length} : undefined
}

/** Where a layout placed its cards and boundaries, by centre and size, as `keepBackRoutes` reads it. */
export interface Placed {
  points: ReadonlyMap<string, Point>
  sizes: ReadonlyMap<string, {width: number; height: number}>
  groups: ReadonlyMap<string, readonly string[]>
  /** The cards inside blocks, which routes meet at their block. */
  blockOf: ReadonlyMap<string, string>
  laidBlocks: ReadonlyMap<string, {x: number; y: number; width: number; height: number}>
}

/** A box by its centre, as a box by its top-left corner. */
const cornered = ({x, y, width, height}: {x: number; y: number; width: number; height: number}): ArrowBox => ({
  x: x - width / 2,
  y: y - height / 2,
  width,
  height,
})

/**
 * Back edges (`back`), routed apart from the rest round the layers, redrawn where they don't keep to the boundaries:
 * from the same ports, leaving and arriving the same ways, round the cards and boundaries on their grid (see
 * `boundaryRoute`).
 */
export function keepBackRoutes(
  routes: Map<string, Spline>,
  back: readonly {id: string; from: string; to: string}[],
  boundaries: RouteBoundaries,
  {points, sizes, groups, blockOf, laidBlocks}: Placed,
): void {
  const list = [...boundaries.values()]
  if (!list.length || !back.length) return
  const boxes = new Map<string, ArrowBox>()
  for (const [id, point] of points) {
    const size = sizes.get(id)
    if (size) boxes.set(id, cornered({...point, ...size}))
  }
  const cards = [...boxes].filter(([id]) => !groups.has(id) && !blockOf.has(id)).map(([, box]) => box)
  for (const block of laidBlocks.values()) cards.push(cornered(block))
  for (const edge of back) {
    const route = routes.get(edge.id)
    const [start] = route ?? [],
      end = route?.at(-1)
    if (!route || !start || !end || start === end) continue
    const own = ownBoundaries(
      boundaries,
      [edge.from, edge.to].flatMap(id => boxes.get(id) ?? []),
      [edge.from, edge.to],
    )
    if (keepsTo(route, list, own)) continue
    const leaving = unit(start, route.find(point => unit(start, point)) ?? end)
    const arriving = unit(route.findLast(point => unit(point, end)) ?? start, end)
    if (!leaving || !arriving) continue
    const redrawn = boundaryRoute(start, end, {leaving, facing: {x: -arriving.x, y: -arriving.y}}, cards, list, own, true)
    if (redrawn) routes.set(edge.id, redrawn)
  }
}

/**
 * The stretch of a card's in face (from `low` to `high` across the layers, top to bottom only) that `count` routes may
 * enter by without crossing a heading above it: the face less the headings of the boundaries holding the card that
 * stand over it, and the room `keepsTo` keeps beside them, the widest part left. The whole face when no heading stands
 * over it, or the part left can't hold `count` ports `hubPortSpacing` apart, `entryInset` from its ends.
 */
export function enterable(
  card: ArrowBox,
  boundaries: readonly ArrowBoundary[],
  low: number,
  high: number,
  count: number,
): readonly [number, number] {
  let parts: [number, number][] = [[low, high]]
  const beside = boundaryGutter / 2 + 1
  for (const boundary of holding(boundaries, card)) {
    const {heading} = boundary
    if (!heading || heading.y + heading.height > card.y) continue
    const [left, right] = [heading.x - beside, heading.x + heading.width + beside]
    parts = parts.flatMap(([a, b]): [number, number][] =>
      right <= a || left >= b
        ? [[a, b]]
        : [...(left > a ? [[a, left] as [number, number]] : []), ...(right < b ? [[right, b] as [number, number]] : [])],
    )
  }
  const widest = parts.reduce<[number, number] | undefined>(
    (best, part) => (!best || part[1] - part[0] > best[1] - best[0] ? part : best),
    undefined,
  )
  const needs = Math.max(0, count - 1) * hubPortSpacing + 2 * entryInset
  return widest && widest[1] - widest[0] >= needs ? widest : [low, high]
}
