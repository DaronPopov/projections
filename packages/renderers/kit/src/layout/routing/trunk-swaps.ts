// Two direct routes into one card that cross, swapped with their trunks.
import type {RoutingContext, Segment} from './context.js'
import {build} from './build.js'
import {runAt} from './runs.js'
import {samePoint} from '../../tolerance.js'
import {pixelTolerance} from '../../constants.js'

/** A route's trunk: every route leaving the same port the same way, turning at the same place. */
function trunkOf(ctx: RoutingContext, segment: Segment): Segment[] {
  const signOf = (member: Segment) => Math.sign(ctx.across(member.end!) - ctx.across(member.start))
  return ctx
    .all()
    .filter(
      other =>
        other.band &&
        samePoint(other.start, segment.start) &&
        signOf(other) === signOf(segment) &&
        Math.abs(runAt(ctx, other) - runAt(ctx, segment)) < pixelTolerance,
    )
}

/**
 * The crossings of the routes, or `undefined` once the polish budget (`RoutingContext.polishing`) runs out before the
 * last of them is counted: one count weighs every route of two trunks against every route that may cross them, so it
 * stops route by route rather than finishing a count the budget no longer pays for.
 */
function crossingsWithin(ctx: RoutingContext, routes: readonly Segment[]): number | undefined {
  let sum = 0
  for (const segment of routes) {
    if (!ctx.polishing()) return undefined
    sum += ctx.crossingsOf(segment)
  }
  return sum
}

/**
 * Two direct routes into one card that cross change places with their trunks, the one that should turn first
 * turning first, when that leaves fewer crossings among the routes they move; otherwise nothing moves. A swap whose
 * counting outlasts the polish budget is abandoned: before anything moves, or with the routes moved back.
 */
export function swapTrunks(ctx: RoutingContext, a: Segment, b: Segment): boolean {
  const {along} = ctx
  // Only routes that turn have runs to trade.
  if (Number.isNaN(runAt(ctx, a)) || Number.isNaN(runAt(ctx, b))) return false
  const [trunkA, trunkB] = [trunkOf(ctx, a), trunkOf(ctx, b)]
  const moving = [...trunkA, ...trunkB]
  const before = crossingsWithin(ctx, moving)
  if (before === undefined) return false
  const hiddenBefore = hidden(ctx, moving)
  const saved = moving.map(segment => segment.run)
  const [ra, rb] = [runAt(ctx, a), runAt(ctx, b)]
  for (const segment of trunkA) segment.run = rb - along(segment.start)
  for (const segment of trunkB) segment.run = ra - along(segment.start)
  moving.forEach(segment => build(ctx, segment))
  const after = crossingsWithin(ctx, moving)
  if (after !== undefined && after < before && hidden(ctx, moving) <= hiddenBefore) return true
  moving.forEach((segment, index) => {
    if (saved[index] === undefined) delete segment.run
    else segment.run = saved[index]
    build(ctx, segment)
  })
  return false
}

/**
 * How many runs of the routes lie on a run of a route drawn differently (`Segment.bundle`), so that one hides the
 * other: a swap that adds one is undone, as separating them did.
 */
function hidden(ctx: RoutingContext, moving: readonly Segment[]): number {
  const others = ctx.all().flatMap(other => (other.route && !moving.includes(other) ? [{other, route: other.route}] : []))
  return moving.reduce(
    (count, segment) =>
      count +
      (segment.route ? ctx.crossRuns(segment.route) : []).filter(run =>
        others.some(
          ({other, route}) =>
            (other.bundle ?? '') !== (segment.bundle ?? '') &&
            ctx
              .crossRuns(route)
              .some(near => Math.abs(near.along - run.along) < 1.5 && Math.min(near.high, run.high) - Math.max(near.low, run.low) > 2),
        ),
      ).length,
    0,
  )
}

/** Last, two direct routes into one card that still cross change places with their trunks. */
export function swapCrossingTrunks(ctx: RoutingContext): void {
  for (const list of ctx.incoming.values()) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (!ctx.polishing()) return
        const [a, b] = [list[i]!, list[j]!]
        if (a.band && b.band && ctx.quickCross(a.route!, b.route!, [a.end!, b.end!], 3)) swapTrunks(ctx, a, b)
      }
    }
  }
}
