// Downward arrows' S turns, and drafted routes down a corridor between cards.
import {arrowHeadReach} from '../arrowhead.js'
import {cardBorderOutset} from '../border.js'
import type {ArrowBox, Point} from '../edge-arrows.js'
import {routeRadius, routeTail} from '../routes/s-bend.js'
import {smoothRoute} from '../routes/smooth.js'
import {trackSpacing} from '../routes/tracks.js'
import {lineSpline, sampleSpline, splinePath, type Spline} from '../splines.js'
import {anyInside, clearance} from './boxes.js'
import {pixelTolerance} from '../constants.js'

/**
 * Where a downward arrow's S turns: in the gap right below its source (up to
 * the next row of cards), so every arrow leaving one card turns together, as
 * one trunk. Undefined when the target is in that next row (the whole span).
 */
function firstBand(start: Point, end: Point, cards: readonly ArrowBox[], outset: number): [number, number] | undefined {
  const next = Math.min(...cards.map(box => box.y).filter(y => y > start.y + 1))
  const span = end.y - arrowHeadReach - start.y
  // Measured to where a head into the next row would stop, so every arrow from one card turns in the same place.
  const high = next - outset - arrowHeadReach - start.y
  return Number.isFinite(high) && high < span - pixelTolerance && high > routeTail + 2 * routeRadius
    ? [Math.min(routeTail, span / 4), high]
    : undefined
}

/**
 * The S a downward `boxEdge` arrow turns on (its band and middle, see
 * `sTurn`), for spreading arrows that share a gap onto separate tracks
 * (`routeTracks`) before routing them. Undefined unless the arrow leaves a
 * card's bottom for another's top.
 */
export function boxEdgeTurn(
  start: Point,
  end: Point,
  cards: readonly ArrowBox[],
  outset = cardBorderOutset(),
): {band: readonly [number, number]} | undefined {
  if (end.y - start.y <= arrowHeadReach) return undefined
  const span = end.y - arrowHeadReach - start.y
  return {band: firstBand(start, end, cards, outset) ?? [Math.min(routeTail, span / 4), span]}
}

/** One S a downward `boxEdge` arrow turns on, as `routeTracks` takes it. */
export interface EdgeTurn {
  /** Where the S starts: the arrow's start for its first S. */
  start: Point
  /** Where the S ends: the arrow's tip for its last S. */
  end: Point
  /** The unit direction the S leaves and arrives along: down, for `boxEdge`'s downward arrows. */
  axis: Point
  /** Whether the S ends with the arrowhead's lead-in: true for the S into the target, false for one into a corridor. */
  lead: boolean
  /** Where along `axis` the S may turn, as distances from `start`. */
  band: readonly [number, number]
}

/** A track's offset, kept to where both of the S's turns keep the full radius in its band. */
export const fitTrack = (band: readonly [number, number], track: number) => {
  const freedom = Math.max(0, (band[1] - band[0]) / 2 - routeRadius)
  return Math.max(-freedom, Math.min(freedom, track))
}

/**
 * A downward arrow from `start` to `end` around the cards in its way, drafted:
 * one S in the gap below its source (where its card's other arrows turn, as
 * one trunk) into the nearest clear corridor between cards (of those as near,
 * the one nearest its source), straight down it on its lane (`lane`, kept
 * inside the corridor), and one S in the gap above its target, ending at the
 * arrowhead's base; each S's run on its track (`tracks`). Undefined when no
 * corridor is clear; `accepts` may refuse a route for another reason (a boundary it
 * doesn't keep to).
 */
export function corridorRoute(
  start: Point,
  end: Point,
  obstacles: readonly ArrowBox[],
  cards: readonly ArrowBox[],
  headLength: number,
  tracks: readonly [number, number],
  outset: number,
  lane = 0,
  accepts: (route: Spline) => boolean = () => true,
) {
  const axis = {x: 0, y: 1}
  const span = end.y - arrowHeadReach - start.y
  const next = Math.min(...cards.map(box => box.y).filter(y => y > start.y + 1))
  const above = Math.max(...cards.map(box => box.y + box.height).filter(y => y < end.y - 1))
  if (!Number.isFinite(next) || !Number.isFinite(above)) return undefined
  const upperBand = [Math.min(routeTail, span / 4), next - outset - arrowHeadReach - start.y] as const
  const lowerBand = [above - start.y, span] as const
  const first = start.y + (upperBand[0] + upperBand[1]) / 2 + fitTrack(upperBand, tracks[0]),
    last = start.y + (lowerBand[0] + lowerBand[1]) / 2 + fitTrack(lowerBand, tracks[1])
  if (last - first < 2 * routeRadius || upperBand[1] - upperBand[0] < 2 * routeRadius || lowerBand[1] - lowerBand[0] < 2 * routeRadius) {
    return undefined
  }
  // Cards the corridor runs beside: those between the two turns.
  const beside = obstacles.filter(box => box.y + box.height > first && box.y < last)
  const edges = [...new Set(beside.flatMap(box => [box.x - clearance, box.x + box.width + clearance]))].toSorted((a, b) => a - b)
  const blocked = (x: number) => beside.some(box => x > box.x - clearance && x < box.x + box.width + clearance)
  const candidates = edges.length ? [edges[0]! - routeRadius, edges.at(-1)! + routeRadius] : []
  for (let index = 0; index + 1 < edges.length; index++) candidates.push((edges[index]! + edges[index + 1]!) / 2)
  const cost = (x: number) => Math.abs(x - start.x) + Math.abs(x - end.x)
  const near = (x: number) => Math.abs(x - start.x)
  for (const middle of candidates.filter(candidate => !blocked(candidate)).toSorted((a, b) => cost(a) - cost(b) || near(a) - near(b))) {
    // The lane, kept between the corridor's sides.
    const low = Math.max(...edges.filter(edge => edge <= middle)),
      high = Math.min(...edges.filter(edge => edge >= middle))
    const x = corridorLaneX({x: middle, low, high}, lane)
    const course = [start, {x: start.x, y: first}, {x, y: first}, {x, y: last}, {x: end.x, y: last}, end]
    const route = smoothRoute(course, axis)
    if (!route) continue
    if (anyInside(sampleSpline(route, 4), obstacles, 1)) continue
    if (!accepts(route)) continue
    const base = {x: end.x, y: end.y - headLength}
    const turns: EdgeTurn[] = [
      {start, end: {x, y: start.y + upperBand[1]}, axis, lead: false, band: upperBand},
      // From the top of its band, so the arrows a card sends down one corridor into different gaps aren't one trunk.
      {start: {x, y: above}, end, axis, lead: true, band: [0, span - (above - start.y)]},
    ]
    const corridor: CorridorRun = {start, end, x: middle, low, high, top: first, bottom: last}
    return {d: splinePath(route.slice(0, -3).concat(lineSpline(route.at(-4)!, base).slice(1))), start, base, end, turns, corridor}
  }
  return undefined
}

/**
 * The gap between two cards a corridor needs to hold `lanes` runs a track apart (see `corridorLanes`), each clear of
 * the cards on either side.
 */
export function corridorWidth(lanes: number, spacing = trackSpacing): number {
  return 2 * clearance + Math.max(0, lanes - 1) * spacing
}

/** A drafted route's run down a corridor between cards (`BoxEdge.corridor`), for `corridorLanes`. */
export interface CorridorRun {
  /** Where the route starts. */
  start: Point
  /** Where the route ends: the arrowhead's tip. */
  end: Point
  /** The corridor's middle, across: where the run lies on lane 0. */
  x: number
  /** The corridor's left side: the farthest left a lane may lie, clear of the card there; `-Infinity` when none is. */
  low: number
  /** The corridor's right side: the farthest right a lane may lie, clear of the card there; `Infinity` when none is. */
  high: number
  /** Where the run starts down the corridor: the middle of the S into it. */
  top: number
  /** Where the run leaves the corridor: the middle of the S out of it. */
  bottom: number
}

/** Where a corridor run lies across in its lane: `lane` off the corridor's middle, kept between its sides. */
export function corridorLaneX(run: Pick<CorridorRun, 'x' | 'low' | 'high'>, lane: number): number {
  return Math.max(run.low, Math.min(run.high, run.x + lane))
}

/**
 * Lanes (`routeBoxEdge`'s `lane`) for drafted routes drawn together, so no
 * two runs down one corridor lie on one another: runs that overlap along it
 * less than `trackSpacing` apart across are spread `trackSpacing` apart about
 * their common middle, moved across as a whole to lie between the corridor's
 * sides (`CorridorRun.low` and `high`), so a corridor outside the cards spreads
 * them over its open side. Routes leaving one point share a lane, as a trunk.
 * Runs entering from the left take the lanes on the left and those from the
 * right the lanes on the right, each side's later entries outermost, so a run
 * entering lower never crosses one already down the corridor on its way in.
 * Returns 0 for a run that shares its corridor with none, and for a route with
 * no corridor run.
 */
export function corridorLanes(runs: readonly (CorridorRun | undefined)[], spacing = trackSpacing): number[] {
  interface Item {
    run: CorridorRun
    index: number
    up?: Item
  }
  const lanes = runs.map(() => 0)
  const items: Item[] = runs.flatMap((run, index) => (run ? [{run, index}] : []))
  const root = (item: Item): Item => (item.up ? (item.up = root(item.up)) : item)
  for (const [at, p] of items.entries()) {
    for (const q of items.slice(at + 1)) {
      if (Math.abs(p.run.x - q.run.x) >= spacing || Math.min(p.run.bottom, q.run.bottom) - Math.max(p.run.top, q.run.top) <= 2) continue
      const [a, b] = [root(p), root(q)]
      if (a !== b) a.up = b
    }
  }
  const groups = new Map<Item, Item[]>()
  for (const item of items) groups.set(root(item), [...(groups.get(root(item)) ?? []), item])
  for (const group of groups.values()) {
    const bundles = new Map<string, {first: Item; members: Item[]}>()
    for (const item of group) {
      const id = `${item.run.start.x.toFixed(1)},${item.run.start.y.toFixed(1)}`
      const bundle = bundles.get(id)
      if (bundle) bundle.members.push(item)
      else bundles.set(id, {first: item, members: [item]})
    }
    if (bundles.size < 2) continue
    // Left of the corridor first, latest entry outermost on each side; then from farther out, then by index.
    const key = ({first: {run, index}}: {first: Item}) => {
      const side = run.start.x < run.x ? 0 : 1
      return [side, side ? run.top : -run.top, side ? run.start.x : -run.start.x, index] as const
    }
    const order = [...bundles.values()].toSorted((a, b) => {
      const [p, q] = [key(a), key(b)]
      return p[0] - q[0] || p[1] - q[1] || p[2] - q[2] || p[3] - q[3]
    })
    // About their common middle, moved as a whole between the corridor's sides; centred between them if too wide.
    const middle = group.reduce((sum, item) => sum + item.run.x, 0) / group.length
    const low = Math.max(...group.map(item => item.run.low)),
      high = Math.min(...group.map(item => item.run.high))
    const reach = ((order.length - 1) / 2) * spacing
    const centre = 2 * reach > high - low ? (low + high) / 2 : Math.max(low + reach, Math.min(high - reach, middle))
    order.forEach((bundle, position) => {
      for (const item of bundle.members) lanes[item.index] = centre + (position - (order.length - 1) / 2) * spacing - item.run.x
    })
  }
  return lanes
}
