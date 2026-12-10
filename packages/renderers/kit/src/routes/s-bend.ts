/**
 * Relationship routes as one clean S, built like a drafted connector: a
 * straight stub leaves the source perpendicular to its face, a quarter circle
 * turns across, a straight run crosses the gap at right angles to the layers,
 * a second quarter circle turns back, and a straight stub enters the target
 * perpendicular to its face, ending with the arrowhead's lead-in. No straight
 * stretch is ever diagonal, every join is tangent-continuous, and a route has
 * one inflection. It is drawn as every route is (`orthogonalSpline`): its
 * turns take `routeRadius`, and a sideways offset under two radii is a brief
 * S (`briefShape`) instead: two bends joined by a short slant, centred in its
 * band and never longer along the axis than two full turns, so it never
 * stretches into a diagonal swoop however tall the gap.
 */

// One clean S: its geometry (`sTurn`) and its drawing (`sBend`, `gappedBend`), and tidying short slivers.
import {arrowHeadReach} from '../arrowhead.js'
import type {Point} from '../edge-arrows.js'
import {joinSplines, lineSpline, type Spline} from '../splines.js'
import {briefFitting, type BriefShape} from './brief.js'
import {orthogonalSpline, turnRadii} from './orthogonal.js'
import {add, dot, frame} from './vector.js'
import {routeRadius, routeTail, routeTolerance, shortestStretch, smallestTurn} from '../constants.js'
export {routeRadius, routeTail, shortestStretch} from '../constants.js'

/**
 * A route without straight stretches shorter than half a unit (the slivers
 * floating-point joins leave): each is dropped and the next stretch starts where the previous
 * one ends, its first handle moved with it, so every remaining join has a
 * direction on both sides.
 */
export function tidyRoute(route: Spline, shortest = shortestStretch): Spline {
  if (route.length <= 4) return route
  const result: Point[] = [route[0]!]
  for (let index = 0; index + 3 < route.length; index += 3) {
    const [p0, p1, p2, p3] = route.slice(index, index + 4) as [Point, Point, Point, Point]
    // A turn is kept however small: dropping one would leave the stretch after it heading off square.
    const span = straight(p0, p1, p2, p3)
      ? Math.hypot(p1.x - p0.x, p1.y - p0.y) + Math.hypot(p2.x - p1.x, p2.y - p1.y) + Math.hypot(p3.x - p2.x, p3.y - p2.y)
      : Infinity
    const last = index + 4 >= route.length
    if (span < shortest && result.length > 1 && !last) continue
    const start = result.at(-1)!
    const shift = {x: start.x - p0.x, y: start.y - p0.y}
    if (span < shortest && last && result.length > 1) {
      // The last sliver: the stretch before it ends where the route must.
      const delta = {x: p3.x - start.x, y: p3.y - start.y}
      result[result.length - 1] = p3
      result[result.length - 2] = {x: result.at(-2)!.x + delta.x, y: result.at(-2)!.y + delta.y}
      continue
    }
    result.push({x: p1.x + shift.x, y: p1.y + shift.y}, p2, p3)
  }
  return result
}

/** Whether a cubic's handles lie on the line between its ends: a straight stretch. */
function straight(p0: Point, p1: Point, p2: Point, p3: Point): boolean {
  const length = Math.hypot(p3.x - p0.x, p3.y - p0.y)
  const off = (point: Point) =>
    length
      ? Math.abs((point.x - p0.x) * (p3.y - p0.y) - (point.y - p0.y) * (p3.x - p0.x)) / length
      : Math.hypot(point.x - p0.x, point.y - p0.y)
  return off(p1) < routeTolerance && off(p2) < routeTolerance
}

/** How `sBend` and `sTurn` shape an S; every option has a default. */
export interface RouteOptions {
  /** End with the arrowhead's straight lead-in (`arrowHeadReach` long); default true. */
  lead?: boolean
  /**
   * Where along the axis the S may turn, as distances from `start`: the stubs
   * fill the rest. Defaults to everything after `routeTail` up to the
   * lead-in. A band starting within `routeTail` gives up that tail where the
   * turns need it.
   */
  band?: readonly [number, number]
  /** Moves the S's middle (its crossing run) this far along the axis from the band's middle: a track in a shared gap. */
  track?: number
  /**
   * The S continues a route at its start (another stretch runs into it there, as through a rank it crosses), so its
   * first turn never gives way to meet `start`; default false.
   */
  joined?: boolean
}

/** How an S turns: its middle along the axis (from `start`), its turns' radii, and its offset across. */
export interface Turn {
  /** Where the S's middle (its crossing run) is, as a distance along the axis from `start`, inside `band`. */
  middle: number
  /** The smaller of its two turns' radii (see `radii`). */
  radius: number
  /**
   * Its two turns' radii, in order: `routeRadius`; for an offset across under two radii, its brief S's bend radius
   * (`brief`), or, where the band can't hold that S, half the offset (two quarter turns meeting); or, only where the
   * band is the whole span, as much as the span holds (a turn meets the route's start or its lead-in).
   */
  radii: readonly [number, number]
  /** How far each turn bends, in radians: a quarter (π/2), or less for a brief S. */
  angle: number
  /** Signed distance across the axis from start to finish. */
  across: number
  /** Where the turns are confined, as distances from `start`. */
  band: readonly [number, number]
  /**
   * The brief S drawn for an offset across under two radii (see `briefShape`), centred on `middle` inside `band`; its
   * bends' radius is `radius`. Absent for two quarter turns.
   */
  brief?: BriefShape
}

/**
 * The geometry `sBend` draws, without drawing it: null for a straight route, which is any `end` on the axis line ahead
 * of `start`, however close (it needs no turn, so no room for one); undefined when `end` is off the line and the band
 * can't hold the S's two quarter turns. Each turn takes `routeRadius`; an offset across under two radii is a brief S
 * (`brief`) centred on the middle inside the band, or, where the band is too short for one, two quarter turns of half
 * the offset that meet with no run between them; the S's middle keeps both turns inside the band. A band's
 * tail (any start within `routeTail`, unless the S is `joined`) and its room before the lead-in (a band that ends there,
 * with a `lead`) give way where the turns or a track need them: the turn there takes the room it has, meeting the
 * route's start or its lead-in, never less than `smallestTurn`. A band too short for two full turns holds the S only
 * when both give way.
 */
export function sTurn(start: Point, end: Point, axis: Point, options: RouteOptions = {}): Turn | null | undefined {
  const lead = options.lead ?? true
  const finish = add(end, axis, lead ? -arrowHeadReach : 0)
  const length = dot({x: finish.x - start.x, y: finish.y - start.y}, axis)
  const across = dot({x: finish.x - start.x, y: finish.y - start.y}, {x: -axis.y, y: axis.x})
  if (Math.abs(across) < routeTolerance && dot({x: end.x - start.x, y: end.y - start.y}, axis) > 0) return null
  if (length < 2) return undefined
  const [from, to] = options.band ?? [Math.min(routeTail, length / 4), length]
  const start0 = Math.max(0, from),
    high = Math.min(length, to)
  // Each turn's radius: the standard one, or half the offset across when the turns meet.
  const wanted = Math.min(routeRadius, Math.abs(across) / 2)
  // A band that starts within the tail (`routeTail`) only keeps a tail, and one that ends at the lead-in only keeps
  // room: either gives way, its turn meeting the route's start or its lead-in, where the band or a track needs it.
  const softStart = start0 <= routeTail + routeTolerance && !options.joined,
    softEnd = high >= length - routeTolerance && lead
  const fits = high - start0 >= 2 * wanted
  const low = fits || !softStart ? start0 : 0
  if (high - low < 2) return undefined
  // Too short for two full turns: only the whole span holds them, each taking the room it has.
  if (!fits && !(softStart && softEnd)) return undefined
  const margin = Math.min(smallestTurn, (high - low) / 2)
  const lowest = softStart ? margin : low + wanted,
    highest = softEnd ? high - margin : high - wanted
  const middle = Math.max(lowest, Math.min(highest, (low + high) / 2 + (options.track ?? 0)))
  // A brief shift: a brief S centred on the middle, kept inside the band (its bends tightening where the band is short).
  const brief = briefFitting(across, 2 * Math.min(middle - low, high - middle))
  if (brief) {
    return {middle, radius: brief.radius, radii: [brief.radius, brief.radius], angle: brief.angle, across, band: [low, high], brief}
  }
  const [, first = 0, second = 0] = turnRadii(
    [
      {x: 0, y: 0},
      {x: middle, y: 0},
      {x: middle, y: across},
      {x: length, y: across},
    ],
    0,
  )
  return {middle, radius: Math.min(first, second), radii: [first, second], angle: Math.PI / 2, across, band: [low, high]}
}

/**
 * The S from `start` to `end`, leaving and arriving along `axis` (a unit
 * vector: down for a top-to-bottom graph, right for left to right): a stub,
 * two quarter turns with the run across between them, or a brief S for a
 * small offset (see `sTurn`), and a stub into the lead-in, drawn as every
 * route is (`orthogonalSpline`).
 * Straight when `end` is on the axis line ahead of `start`, however close;
 * undefined when it is off that line and the band can't hold the turns.
 */
export function sBend(start: Point, end: Point, axis: Point, options: RouteOptions = {}): Spline | undefined {
  const lead = options.lead ?? true
  const finish = add(end, axis, lead ? -arrowHeadReach : 0)
  const turn = sTurn(start, end, axis, options)
  if (turn === undefined) return undefined
  // Straight: through the lead-in's start when it is ahead of `start`, else one stretch, shorter than a lead-in.
  if (turn === null) {
    const ahead = dot({x: finish.x - start.x, y: finish.y - start.y}, axis)
    if (ahead <= shortestStretch) return lineSpline(start, end)
    return lead ? joinSplines(lineSpline(start, finish), lineSpline(finish, end)) : lineSpline(start, end)
  }
  const f = frame(axis)
  const along = f.along(start) + turn.middle
  const corners = [f.point(along, f.across(start)), f.point(along, f.across(start) + turn.across)]
  return tidyRoute(orthogonalSpline([start, ...corners, end], {lead: lead ? arrowHeadReach : 0, briefRoom: turn.brief?.extent ?? 0}))
}

/**
 * The S confined to `[from, to]` along the axis (distances from `start`):
 * straight stubs outside it. Used to fit an S through the gap between two
 * rows of cards when a full-height one would cross a card.
 */
export function gappedBend(
  start: Point,
  end: Point,
  axis: Point,
  from: number,
  to: number,
  options: RouteOptions = {},
): Spline | undefined {
  if (to - from < 2) return undefined
  return sBend(start, end, axis, {...options, band: [from, to]})
}
