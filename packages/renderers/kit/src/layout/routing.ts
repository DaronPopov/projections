// Relationship routes between laid-out cards.
import {trackSpacing} from '../routes/tracks.js'
import {joinSplines, type Spline} from '../splines.js'
import type {RoutePorts} from './model.js'
import {build} from './routing/build.js'
import {relieveCrowded} from './routing/around.js'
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
  ctx.settling = true
  for (const list of ctx.segments.values()) for (const segment of list) build(ctx, segment)
  // Routes round the boundaries were placed against the routes built before them: placed again against them all.
  // Round the routes into their cards too, now that those are built.
  for (const segment of [...ctx.aroundBoundaries]) if (ctx.crossingsOf(segment)) build(ctx, segment, true)
  swapBoundaryPorts(ctx)
  ctx.settling = false
  separateRuns(ctx)
  // Crowding only grows: once it reaches the widest gap's, the next try is at that gap whatever happens next.
  if (redone && ctx.crowding >= redone.widest) {
    routingWork.stopped++
    return {crowding: ctx.crowding}
  }
  untangleConverging(ctx)
  // Turns moved to keep converging routes apart may now lie on another gap's runs: separate them again.
  separateRuns(ctx)
  // Crowding is final now: the passes after this still move runs, but only `separateRuns` raises crowding. A try it
  // redoes needn't swap trunks or unhide routes.
  if (redone && ctx.crowding > redone.above) {
    routingWork.stopped++
    return {crowding: ctx.crowding}
  }
  // Routes through a corridor were placed against the routes built before them: placed again against them all.
  rebuildCorridors(ctx)
  // Last, two direct routes into one card that still cross change places with their trunks.
  swapCrossingTrunks(ctx)
  // And where two routes drawn differently still run on one course, one moves off it.
  unhide(ctx)
  // Last, a route among boundaries beside another goes round the boundaries and the routes instead.
  relieveCrowded(ctx)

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

/**
 * Among boundaries, two routes into one card, or out of one, that cross are built again turning late (in the gap
 * above their cards), and those into one card with their ports traded, keeping whichever leaves fewest crossings
 * among the routes sharing their ends: a route that goes round a boundary, or down a corridor beside one, reaches
 * its port from the side it comes from, so ports taken in the order of the sources can cross there.
 */
function swapBoundaryPorts(ctx: RoutingContext): void {
  if (!ctx.input.boundaries?.length) return
  const leaving = new Map<string, Segment[]>()
  for (const segment of ctx.all()) leaving.set(segment.from, [...(leaving.get(segment.from) ?? []), segment])
  for (const list of [...ctx.incoming.values(), ...leaving.values()]) {
    for (const [index, a] of list.entries()) {
      for (const b of list.slice(index + 1)) {
        // Every route sharing an end with either: the only crossings rebuilding the two can change.
        const touched = new Set([...ctx.sharingAnEnd(a), ...ctx.sharingAnEnd(b)])
        const count = () => [...touched].reduce((sum, segment) => sum + (segment.route ? ctx.crossingsOf(segment) : 0), 0)
        const shared = a.to === b.to ? [a.end!, b.end!] : [a.end!, b.end!, a.start]
        if (!a.route || !b.route || !ctx.quickCross(a.route, b.route, shared, a.to === b.to ? 3 : 6)) continue
        const before = count()
        const saved = [a, b].map(segment => ({...segment}))
        const restore = (from: readonly Segment[]) => {
          for (const [at, segment] of [a, b].entries()) {
            for (const key of Object.keys(segment) as (keyof Segment)[]) if (!(key in from[at]!)) delete segment[key]
            Object.assign(segment, from[at])
          }
        }
        // Each way of the two: ports traded or not, and either turning late (in the gap above the card).
        let best = {crossings: before, state: saved, apart: false}
        const ways = (a.to === b.to ? [false, true] : [false]).flatMap(traded =>
          (
            [
              [true, false],
              [false, true],
              [true, true],
              [false, false],
            ] as const
          )
            .filter(late => traded || late[0] || late[1])
            .map(late => ({traded, late})),
        )
        // The first way that leaves the two apart, with fewer crossings in all, is taken.
        for (const {traded, late} of ways) {
          if (best.apart) break
          {
            restore(saved)
            if (traded) [a.end, b.end] = [b.end!, a.end!]
            for (const [at, segment] of [a, b].entries()) {
              if (late[at]) segment.late = true
              else delete segment.late
            }
            build(ctx, a, true)
            build(ctx, b, true)
            const crossings = count()
            if (crossings < best.crossings) {
              const apart = !ctx.quickCross(
                a.route!,
                b.route!,
                [a.end!, b.end!, ...(a.to === b.to ? [] : [a.start])],
                a.to === b.to ? 3 : 6,
              )
              best = {crossings, state: [a, b].map(segment => ({...segment})), apart}
            }
          }
        }
        restore(best.state)
      }
    }
  }
}
