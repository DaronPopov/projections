// A segment's course round the cards and boundaries on their grid, when no S and no corridor keeps to the boundaries.
import type {ArrowBox, Point} from '../../edge-arrows.js'
import {routeAroundCards, type Run} from '../../edge-arrows/grid.js'
import {trackSpacing} from '../../routes/tracks.js'
import {smoothRoute} from '../../routes/smooth.js'
import type {Spline} from '../../splines.js'
import {straightRuns} from '../geometry.js'
import type {RoutingContext, Segment} from './context.js'
import type {LayoutBoundary} from '../boundaries.js'

/** How far beyond its ends a course round the boundaries may stray, in layout units: the grid it searches. */
const reach = 240

/**
 * The course from a segment's source to its target card on the grid of the cards' and boundaries' edges (see
 * `routeAroundCards`): round the cards near it, crossing outlines only to leave or enter its own boundaries, through
 * the gaps between the others, as one S per jog. Undefined when there are no boundaries, it ends at a junction, or no
 * course runs forward and keeps clear (see `RoutingContext.clear`).
 */
export function boundaryCourse(
  ctx: RoutingContext,
  segment: Segment,
  own: readonly string[],
  /** Go round the routes already built that share its ends too, where it can. */
  converge = false,
  /** And keep a track off every other route's runs, where it can (see `relieveCrowded`). */
  apart = false,
): Spline | undefined {
  const boundaries = ctx.input.boundaries ?? []
  if (!boundaries.length || !ctx.cards.has(segment.from) || !ctx.cards.has(segment.to)) return undefined
  const {axis, box} = ctx
  const start = segment.start,
    end = segment.end!
  const left = Math.min(start.x, end.x) - reach,
    right = Math.max(start.x, end.x) + reach,
    top = Math.min(start.y, end.y) - reach,
    bottom = Math.max(start.y, end.y) + reach
  const near = (b: ArrowBox) => b.x < right && b.x + b.width > left && b.y < bottom && b.y + b.height > top
  // Its own cards keep the grid's clearance alone: its ends are on their faces.
  const cards: (ArrowBox & {own: boolean})[] = [...ctx.cardsNear(left, right, top, bottom)].flatMap(id => {
    const card = box(id)
    const corner = {x: card.x - card.width / 2, y: card.y - card.height / 2, width: card.width, height: card.height}
    return near(corner) ? [{...corner, own: own.includes(id)}] : []
  })
  const kept = boundaries.filter(near)
  const backward: Point = {x: -axis.x, y: -axis.y}
  const owned = ctx.ownBoundaries(own)
  const rounding = converge || (segment.converge ?? false)
  const converging = rounding ? convergingRuns(ctx, segment) : []
  const runs = apart || segment.converge ? besideRuns(ctx, segment, {left, right, top, bottom}) : []
  // Found once for the same ports (and routes round it): routing rebuilds a segment many times.
  const memo = JSON.stringify([start, end, segment.lead, converging, runs])
  const known = ctx.boundaryCourses.get(segment)
  if (known?.memo === memo) return known.route
  const route = search(ctx, segment, own, {cards, kept, owned, converging, runs, backward})
  ctx.boundaryCourses.set(segment, {memo, route})
  return route
}

/** `boundaryCourse`'s search, once its inputs are gathered. */
function search(
  ctx: RoutingContext,
  segment: Segment,
  own: readonly string[],
  {
    cards,
    kept,
    owned,
    converging,
    runs,
    backward,
  }: {
    cards: readonly (ArrowBox & {own: boolean})[]
    kept: readonly LayoutBoundary[]
    owned: ReadonlySet<LayoutBoundary>
    converging: ArrowBox[]
    runs: readonly Run[]
    backward: Point
  },
): Spline | undefined {
  const {axis} = ctx
  const start = segment.start,
    end = segment.end!
  // First round the routes already into its card too, so it doesn't cross them; failing that, round the cards alone.
  // A lane whose turns, drawn as S bends, come too near a card's corner is closed with a margin, for one further out.
  // Off the other routes' runs, a track aside, where it can be.
  const tries = [
    ...(runs.length ? [{avoid: converging, beside: runs}] : []),
    ...(converging.length ? [{avoid: converging, beside: []}] : []),
    {avoid: [], beside: []},
  ]
  for (const {avoid, beside} of tries) {
    for (const margin of [0, turnMargin]) {
      const plain = !avoid.length && !beside.length
      // A course round the cards and boundaries alone depends only on its ends: found once.
      const memo = plain ? JSON.stringify([start, end, margin, [...owned].map(boundary => boundary.id)]) : undefined
      let course = memo === undefined ? undefined : ctx.plainCourses.get(memo)
      if (memo === undefined || !ctx.plainCourses.has(memo)) {
        const grown = cards.map(card => grow(card, card.own ? 0 : margin))
        // Going round other routes is worth a short search; the course round the cards alone, a long one.
        const budget = plain ? searchBudget : roundingBudget
        course = routeAroundCards(start, end, axis, backward, [...grown, ...avoid], kept, owned, beside, trackSpacing, budget)
        if (memo !== undefined) ctx.plainCourses.set(memo, course)
      }
      // Grown cards only close lanes: with no course, none is found with a margin either.
      if (!course) break
      // Only a course that runs forward, one S per jog: never one that doubles back round a card.
      const route = smoothRoute(course, axis, {lead: segment.lead})
      if (route && ctx.clear(route, own)) return route
    }
  }
  return undefined
}

/**
 * Most steps a course's search takes (see `routeAroundCards`): a course round a few boundaries takes a few thousand,
 * and one that finds none in a dense graph gives up rather than search the whole grid.
 */
const searchBudget = 20000
/** Most steps a search for a course round other routes as well takes, before it settles for the cards alone. */
const roundingBudget = 8000

/** Room a course's lanes keep from cards beyond the grid's own, so its S bends never cut a card's corner. */
const turnMargin = 8

const grow = (box: ArrowBox, margin: number): ArrowBox =>
  margin ? {x: box.x - margin, y: box.y - margin, width: box.width + 2 * margin, height: box.height + 2 * margin} : box

/**
 * The straight runs of the other routes built into a segment's card, and of those leaving its port with it but for
 * the stub they share there, as thin boxes a course goes round.
 */
function convergingRuns(ctx: RoutingContext, segment: Segment): ArrowBox[] {
  const start = segment.start
  const atStart = (point: Point) => Math.hypot(point.x - start.x, point.y - start.y) < 0.5
  const siblings = ctx
    .sharingAnEnd(segment)
    .filter(other => other !== segment && other.route && (other.to === segment.to || atStart(other.start)))
  return siblings.flatMap(other =>
    straightRuns(other.route!)
      .filter(({from, to}) => !atStart(from) && !atStart(to))
      .map(({from, to}) => ({
        x: Math.min(from.x, to.x),
        y: Math.min(from.y, to.y),
        width: Math.abs(to.x - from.x),
        height: Math.abs(to.y - from.y),
      })),
  )
}

/**
 * The straight runs of every other route near a segment, but for those leaving its port with it at the stub they
 * share there, for its course to keep a track off (see `routeAroundCards`'s `runs`).
 */
export function besideRuns(
  ctx: RoutingContext,
  segment: Segment,
  {left, right, top, bottom}: {left: number; right: number; top: number; bottom: number},
): Run[] {
  const start = segment.start
  const atStart = (point: Point) => Math.hypot(point.x - start.x, point.y - start.y) < 0.5
  return ctx.all().flatMap(other =>
    other === segment || !other.route
      ? []
      : straightRuns(other.route).flatMap(({from, to}): Run[] => {
          if (atStart(from) || atStart(to)) return []
          if (Math.max(from.x, to.x) < left || Math.min(from.x, to.x) > right) return []
          if (Math.max(from.y, to.y) < top || Math.min(from.y, to.y) > bottom) return []
          const horizontal = Math.abs(from.y - to.y) < 0.01
          if (!horizontal && Math.abs(from.x - to.x) >= 0.01) return []
          return horizontal
            ? [{horizontal, at: from.y, low: Math.min(from.x, to.x), high: Math.max(from.x, to.x)}]
            : [{horizontal, at: from.x, low: Math.min(from.y, to.y), high: Math.max(from.y, to.y)}]
        }),
  )
}

/** How many of a route's straight runs lie beside one of `runs`, parallel, closer than a track, for over 2 units. */
export function runsBeside(route: Spline, runs: readonly Run[]): number {
  return straightRuns(route).filter(({from, to}) => {
    const horizontal = Math.abs(from.y - to.y) < 0.01
    if (!horizontal && Math.abs(from.x - to.x) >= 0.01) return false
    const at = horizontal ? from.y : from.x
    const [low, high] = horizontal ? [Math.min(from.x, to.x), Math.max(from.x, to.x)] : [Math.min(from.y, to.y), Math.max(from.y, to.y)]
    return runs.some(
      run => run.horizontal === horizontal && Math.abs(run.at - at) < trackSpacing - 0.01 && Math.min(high, run.high) - Math.max(low, run.low) > 2,
    )
  }).length
}

/** The other routes' runs a segment's route lies beside, closer than a track (see `runsBeside`). */
export function besideOthers(ctx: RoutingContext, segment: Segment): number {
  if (!segment.route) return 0
  return runsBeside(segment.route, besideRuns(ctx, segment, {left: -Infinity, right: Infinity, top: -Infinity, bottom: Infinity}))
}

/**
 * Once every route is built, a route among boundaries that runs beside another, closer than a track (an S pushed past
 * a heading, `Segment.pushed`, which drops from its source beside the routes there, or a course round the boundaries
 * on another's line) goes round the boundaries and the routes instead (see `boundaryCourse`), for good
 * (`Segment.around`), when that crosses no more routes sharing its ends and runs beside fewer.
 */
export function relieveCrowded(ctx: RoutingContext): void {
  if (!ctx.input.boundaries?.length) return
  for (const segment of ctx.all()) {
    if (!segment.route || !(segment.pushed || ctx.aroundBoundaries.has(segment))) continue
    const beside = besideOthers(ctx, segment)
    if (!beside) continue
    const crossings = ctx.crossingsOf(segment)
    const found = {...segment}
    const around = boundaryCourse(ctx, segment, [segment.from, segment.to], true, true)
    if (!around) continue
    segment.route = around
    if (ctx.crossingsOf(segment) <= crossings && besideOthers(ctx, segment) < beside) {
      delete segment.bend
      delete segment.band
      delete segment.track
      delete segment.pushed
      segment.around = true
      segment.converge = true
      ctx.aroundBoundaries.add(segment)
    } else Object.assign(segment, found)
  }
}
