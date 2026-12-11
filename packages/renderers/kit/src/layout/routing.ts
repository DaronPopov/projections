// Relationship routes between laid-out cards.
import {trackSpacing} from '../routes/tracks.js'
import {joinSplines, type Spline} from '../splines.js'
import type {RoutePorts} from './model.js'
import {build} from './routing/build.js'
import {routingContext, type RoutingContext, type RoutingInput, type Segment} from './routing/context.js'
import {untangleConverging} from './routing/converge.js'
import {assign, byLeaving} from './routing/ports.js'
import {separateRuns} from './routing/separate.js'
import {swapCrossingTrunks} from './routing/trunk-swaps.js'
import {unhide} from './routing/unhide.js'
import {routingWork} from './routing-work.js'

/**
 * When a try at a layer gap is certain to be laid out again, wider (see `layOutFitting`), so its routes would never be
 * used. Crowding only grows, and only while runs are separated, so routing stops at the first of these it meets.
 */
export interface Redone {
  /** Crowding at which the next try's gap is the widest, whatever the rest of routing finds. */
  widest: number
  /** Crowding above which the try is redone; it is final once runs are separated the last time. */
  above: number
  /**
   * The last try's crowding, for a try at a gap grown from it: within `above` of it, the growth relieved nothing, so
   * the try is kept rather than redone. Routing stops early only once its crowding has passed it.
   */
  last?: number
}

/** Whether a try whose crowding is final is laid out again (see `Redone`). */
export function isRedone(crowding: number, redone: Redone): boolean {
  return crowding > redone.above && !unrelieved(crowding, redone.above, redone.last)
}

/**
 * Whether a grown try's crowding is its last try's (`last`, when given), within `above`, the crowding a layout lets be:
 * growing relieved nothing.
 */
export function unrelieved(crowding: number, above: number, last: number | undefined): boolean {
  return last !== undefined && Math.abs(crowding - last) <= above
}

/**
 * Every relationship's route, drawn as one S between its cards' ports
 * (`sBend`) wherever that S passes clear of every other card, and otherwise
 * along ELK's orthogonal course around them, one S per jog (`smoothRoute`).
 * A card's outgoing relationships share one port, the middle of its out face,
 * so they leave together and part as they turn. Its incoming relationships
 * get ports spread over its in face in the order they approach, so routes
 * converging on one card never cross. With `redone`, routing stops, returning
 * no routes, as soon as its crowding (see `crowding`) says the try is laid out again.
 */
export function routeEdges(
  input: RoutingInput,
  redone?: Redone,
): {routes: Map<string, Spline>; ports: Map<string, RoutePorts>; crowding: number} | {crowding: number} {
  const ctx = routingContext(input)
  // First where each route leaves its source, then where it enters the gap above the target.
  for (const [target, list] of ctx.incoming) assign(ctx, target, byLeaving(ctx, list))
  for (const list of ctx.segments.values()) for (const segment of list) build(ctx, segment)
  separateRuns(ctx)
  // Crowding only grows: once it reaches the widest gap's, the next try is at that gap whatever happens next, unless it
  // may yet end where the last try's did.
  if (redone && ctx.crowding >= redone.widest && (redone.last === undefined || ctx.crowding > redone.last + redone.above)) {
    routingWork.stopped++
    return {crowding: ctx.crowding}
  }
  // Past the polish budget (`RoutingContext.polishing`), each pass below leaves the routes as they are.
  untangleConverging(ctx)
  // Turns moved to keep converging routes apart may now lie on another gap's runs: separate them again.
  separateRuns(ctx)
  // Crowding is final now: the passes after this still move runs, but only `separateRuns` raises crowding. A try it
  // redoes needn't swap trunks or unhide routes.
  if (redone && isRedone(ctx.crowding, redone)) {
    routingWork.stopped++
    return {crowding: ctx.crowding}
  }
  // Routes through a corridor were placed against the routes built before them: placed again against them all.
  rebuildCorridors(ctx)
  // Last, two direct routes into one card that still cross change places with their trunks.
  swapCrossingTrunks(ctx)
  // And where two routes drawn differently still run on one course, one moves off it.
  unhide(ctx)

  const routes = new Map<string, Spline>()
  const ports = new Map<string, RoutePorts>()
  for (const edge of input.edges) {
    const list = ctx.segments.get(edge.id)!
    const route = list.map(segment => segment.route!).reduce(joinSplines)
    if (route.some(point => !Number.isFinite(point.x) || !Number.isFinite(point.y))) {
      throw new Error(`Graph layout did not produce a route for "${edge.id}".`)
    }
    routes.set(edge.id, route)
    const source = ctx.box(edge.from),
      target = ctx.box(edge.to)
    const only = list.length === 1 ? list[0] : undefined
    ports.set(edge.id, {
      from: {x: route[0]!.x - source.x, y: route[0]!.y - source.y},
      to: {x: route.at(-1)!.x - target.x, y: route.at(-1)!.y - target.y},
      ...(only?.bend ? {bend: only.bend, ...(only.track !== undefined && only.track !== 0 ? {track: only.track} : {})} : {}),
    })
  }
  routingWork.routed++
  return {routes, ports, crowding: ctx.crowding}
}

/**
 * Routes through a corridor (see `corridorRoute`) whose turns run on another card's runs, placed again now that every
 * other route is in place: one built before the routes around it turns where they run later, and `separateRuns` moves
 * only direct runs. Placed against them all, its turns keep a track off their runs, so the two read as lines of their
 * own rather than one line from either card.
 */
function rebuildCorridors(ctx: RoutingContext): void {
  for (const list of ctx.segments.values()) {
    for (const segment of list) {
      if (!ctx.polishing()) return
      const route = segment.route
      if (!route || route !== ctx.corridors.get(segment)?.route || !onOtherRuns(ctx, segment, route)) continue
      ctx.corridors.delete(segment)
      build(ctx, segment)
    }
  }
}

/** Whether a run of `route` across the layers lies on one of a route leaving another card, within half a track. */
function onOtherRuns(ctx: RoutingContext, segment: Segment, route: Spline): boolean {
  const others = ctx.all().flatMap(other => (other.from !== segment.from && other.route ? ctx.crossRuns(other.route) : []))
  return ctx
    .crossRuns(route)
    .some(run =>
      others.some(
        other => Math.abs(other.along - run.along) < trackSpacing / 2 && Math.min(other.high, run.high) - Math.max(other.low, run.low) > 2,
      ),
    )
}
