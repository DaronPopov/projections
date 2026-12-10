// ELK's orthogonal courses as routes: straight runs and standard turns (see `orthogonalSpline`).
import {arrowHeadReach} from '../arrowhead.js'
import type {Point} from '../edge-arrows.js'
import type {Spline} from '../splines.js'
import {cleanPolyline, orthogonalSpline} from './orthogonal.js'
import {tidyRoute, type RouteOptions} from './s-bend.js'
import {frame} from './vector.js'
import {routeTolerance} from '../constants.js'

/**
 * An orthogonal route (legs along and across the axis, as ELK's router draws
 * them around cards) drawn the way every route is (`orthogonalSpline`): its
 * legs straight and its corners quarter turns of `routeRadius`, smaller only
 * where a leg is too short to hold one, so the route keeps ELK's course and
 * every jog reads as one S of two standard turns. Undefined when the route
 * doesn't alternate legs along and across the axis, moving forward along it
 * (a route that loops back), or its last leg can't hold the arrowhead's lead-in.
 */
export function smoothRoute(polyline: readonly Point[], axis: Point, options: RouteOptions = {}): Spline | undefined {
  const lead = options.lead ?? true
  const f = frame(axis)
  const points = cleanPolyline(polyline)
  if (points.length < 2) return undefined
  const isAlong = (a: Point, b: Point) => Math.abs(f.across(b) - f.across(a)) < routeTolerance && f.along(b) - f.along(a) > routeTolerance
  const isAcross = (a: Point, b: Point) => Math.abs(f.along(b) - f.along(a)) < routeTolerance
  // Legs alternate along, across, along, …, along.
  if (points.length % 2) return undefined
  for (let index = 0; index + 1 < points.length; index++) {
    if (index % 2 ? !isAcross(points[index]!, points[index + 1]!) : !isAlong(points[index]!, points[index + 1]!)) return undefined
  }
  const reach = lead ? arrowHeadReach : 0
  if (f.along(points.at(-1)!) - f.along(points.at(-2)!) - reach < 2) return undefined
  return tidyRoute(orthogonalSpline(points, {lead: reach}))
}
