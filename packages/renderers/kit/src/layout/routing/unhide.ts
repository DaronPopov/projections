// Routes drawn differently pulled apart where one would hide the other: the last pass of routing.
import {routeRadius} from '../../routes/s-bend.js'
import {trackSpacing} from '../../routes/tracks.js'
import {courseIndex} from '../../routes/courses.js'
import type {RoutingContext, Segment} from './context.js'
import {build} from './build.js'
import {moveRun, restoreRun, runAt} from './runs.js'
import {unhideAttempts} from '../../constants.js'

/**
 * Last, where a route still runs along one drawn differently (each moved where it was best for its own gap, two turns can
 * still meet on one course), one of them moves off: a direct S's run along its band, a route through a corridor chosen
 * again with every other route in place. It crosses routes drawn differently if it must, as a hidden line is worse than
 * any crossing, and never comes to lie on a third route drawn differently. Each route is moved at most once.
 */
export function unhide(ctx: RoutingContext): void {
  const all = ctx.all().filter(segment => !!segment.route)
  const index = courseIndex<Segment>(segment => segment.bundle ?? '')
  for (const segment of all) index.set(segment, segment.route ?? [])
  const tried = new Set<Segment>()
  // Whether a segment, indexed again where it now runs, runs along none drawn differently.
  const clear = (segment: Segment) => {
    index.set(segment, segment.route ?? [])
    return index.along(segment).length === 0
  }
  for (const a of all) {
    if (!ctx.polishing()) return
    for (const b of index.along(a)) {
      for (const segment of [b, a]) {
        if (tried.has(segment)) continue
        tried.add(segment)
        const moved = segment.band ? moveOff(ctx, segment, () => clear(segment)) : reroute(ctx, segment, () => clear(segment))
        if (moved) break
      }
    }
  }
}

/** Moves a segment's run along its band, nearest places first, to the first where `clear` holds; whether it moved. */
function moveOff(ctx: RoutingContext, segment: Segment, clear: () => boolean): boolean {
  const now = runAt(ctx, segment)
  if (!Number.isFinite(now) || !segment.band) return false
  const start = ctx.along(segment.start)
  const [low, high] = [start + segment.band[0] + routeRadius, start + segment.band[1] - routeRadius]
  const places: number[] = []
  for (let offset = trackSpacing / 2; places.length < 2 * unhideAttempts && offset <= high - low; offset += trackSpacing / 2) {
    for (const place of [now + offset, now - offset]) if (place >= low - 0.01 && place <= high + 0.01) places.push(place)
  }
  const saved = segment.run
  for (const place of places.slice(0, unhideAttempts)) {
    if (!moveRun(ctx, segment, place, {alike: true})) continue
    if (clear()) return true
    restoreRun(ctx, segment, saved)
  }
  clear()
  return false
}

/**
 * Routes a segment that has no band (through a corridor, or ELK's course) again, its corridor chosen afresh now that every
 * other route is in place (see `corridorRoute`, which keeps off routes drawn differently); kept where `clear` holds,
 * else put back as it was. Whether it moved.
 */
function reroute(ctx: RoutingContext, segment: Segment, clear: () => boolean): boolean {
  const saved = {...segment}
  const corridor = ctx.corridors.get(segment)
  ctx.corridors.delete(segment)
  build(ctx, segment)
  if (clear()) return true
  if (saved.route) segment.route = saved.route
  if (saved.bend) segment.bend = saved.bend
  else delete segment.bend
  if (saved.band) segment.band = saved.band
  else delete segment.band
  if (saved.track === undefined) delete segment.track
  else segment.track = saved.track
  if (corridor) ctx.corridors.set(segment, corridor)
  clear()
  return false
}
