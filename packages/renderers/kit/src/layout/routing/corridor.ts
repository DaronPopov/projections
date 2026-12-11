// A route through a clear corridor between cards: an S into it, straight along it, and an S into the port.
import {arrowHeadReach} from '../../arrowhead.js'
import {routeRadius, routeTail} from '../../routes/s-bend.js'
import {trackSpacing} from '../../routes/tracks.js'
import type {Spline} from '../../splines.js'
import {routeClearance, type RoutingContext, type Segment} from './context.js'
import {better, corridorAttempt, type Attempt} from './corridor-attempt.js'

/**
 * Past cards in the way: an S into a clear corridor between them, straight along it, and an S into the port,
 * through the corridor that crosses fewest routes sharing an end with this one, then the shortest.
 */
export function corridorRoute(ctx: RoutingContext, segment: Segment, own: readonly string[]): Spline | undefined {
  const {along, across, box, depth, breadth, cards, firstGap, previousLayer} = ctx
  const start = segment.start,
    end = segment.end!
  const finish = along(end) - (segment.lead ? arrowHeadReach : 0)
  const first = (along(start) + Math.min(routeTail, (finish - along(start)) / 4) + firstGap(segment.from) - arrowHeadReach) / 2
  const last = (previousLayer(segment.to) + finish) / 2
  if (!Number.isFinite(first) || !Number.isFinite(last) || last - first < 2 * routeRadius) return undefined
  if (first - along(start) < routeRadius || finish - last < routeRadius) return undefined
  // Cards beside the corridor: those between its two turns. Cards with no relationships block it, but no corridor runs
  // along them, between them and the rest.
  const near = [...cards].filter(id => !own.includes(id) && along(box(id)) + depth(id) / 2 > first && along(box(id)) - depth(id) / 2 < last)
  const beside = near.filter(id => !ctx.input.loose?.has(id))
  const edges = [
    ...new Set(
      beside.flatMap(id => [across(box(id)) - breadth(id) / 2 - routeClearance, across(box(id)) + breadth(id) / 2 + routeClearance]),
    ),
  ].toSorted((a, b) => a - b)
  if (!edges.length) return undefined
  const blocked = (value: number) => near.some(id => Math.abs(value - across(box(id))) < breadth(id) / 2 + routeClearance)
  const candidates = [edges[0]! - routeRadius, edges.at(-1)! + routeRadius]
  for (let index = 0; index + 1 < edges.length; index++) candidates.push((edges[index]! + edges[index + 1]!) / 2)
  const attempt = corridorAttempt(ctx, segment, own, first, last, end)
  let best: Attempt | undefined
  // The four shortest clear corridors.
  // A lane a route drawn differently already takes is shared only a track or two aside, so neither hides the other.
  const shifted = candidates.flatMap(value =>
    attempt.hides(value, first, last) ? [value, ...[1, -1, 2, -2].map(step => value + step * trackSpacing)] : [value],
  )
  const nearest = shifted
    .filter(value => !blocked(value))
    .toSorted((a, b) => Math.abs(a - across(start)) + Math.abs(a - across(end)) - Math.abs(b - across(start)) - Math.abs(b - across(end)))
    .slice(0, 8)
  // Shortest first: the first with no crossings, no lane on another's and nothing beside it is the best there is. Once
  // the polish budget is spent, the best found so far is taken (`RoutingContext.polishing`).
  for (const value of nearest) {
    if (!ctx.polishing()) break
    const tried = attempt.route(value, first, last, best?.score)
    if (tried && better(tried.score, best?.score)) best = tried
    if (best && !best.crossings && !best.hidden && !best.close) break
  }
  // Turns beside another route's run, or on one drawn differently, move a track or two either way, where they keep the
  // full radius.
  if (best && (best.close !== 0 || best.hidden !== 0)) best = shiftTurns(ctx, segment, attempt, best, first, last, finish)
  return best?.route
}

/** The best corridor route's turns moved a track or two either way, off another route's run. */
function shiftTurns(
  ctx: RoutingContext,
  segment: Segment,
  attempt: ReturnType<typeof corridorAttempt>,
  found: Attempt,
  first: number,
  last: number,
  finish: number,
): Attempt {
  const {along, across, firstGap, previousLayer} = ctx
  const start = segment.start,
    end = segment.end!
  let best = found
  const shifts = [0, -trackSpacing, trackSpacing, -2 * trackSpacing, 2 * trackSpacing]
  const firstLimit = firstGap(segment.from) - arrowHeadReach - routeRadius
  const firsts = shifts
    .map(shift => first + shift)
    .filter(value => value - along(start) >= routeRadius + 8 - 0.01 && value <= firstLimit + 0.01)
  const lasts = shifts
    .map(shift => last + shift)
    .filter(value => finish - value >= routeRadius - 0.01 && value - previousLayer(segment.to) >= routeRadius - 0.01)
  const value = best.value
  // Least crowded first (counted without building a route); the first clear of crossings and runs is taken.
  const pairs = firsts
    .flatMap(jog =>
      lasts.map(turn => ({jog, turn, close: attempt.crowded(jog, across(start), value) + attempt.crowded(turn, value, across(end))})),
    )
    .filter(pair => best.crossings !== 0 || best.hidden !== 0 || pair.close < best.close)
    .toSorted(
      (a, b) => a.close - b.close || Math.abs(a.jog - first) + Math.abs(a.turn - last) - Math.abs(b.jog - first) - Math.abs(b.turn - last),
    )
  // A crossing or a hidden line is worth the whole search; crowding alone, the few least crowded.
  for (const {jog, turn} of best.crossings || best.hidden ? pairs : pairs.slice(0, 6)) {
    if (!ctx.polishing()) break
    const tried = attempt.route(value, jog, turn, best.score)
    if (tried && better(tried.score, best.score)) best = tried
    if (!best.crossings && !best.close && !best.hidden) break
  }
  return best
}
