// Spline geometry of routes: rounded orthogonal routes and their straight runs.
import type {Point} from '../edge-arrows.js'
import {orthogonalSpline} from '../routes/orthogonal.js'
import type {Spline} from '../splines.js'

/**
 * A route through `polyline` drawn as every route is (`orthogonalSpline`): its
 * legs made horizontal or vertical, and every corner a quarter turn of
 * `routeRadius`, smaller only where a leg is too short to hold it, so a
 * dogleg between layers reads as one S of two standard turns.
 */
export function roundedSpline(polyline: readonly Point[]): Spline {
  return orthogonalSpline(polyline)
}

/** A route's straight stretches longer than a unit. */
export function straightRuns(route: Spline): {from: Point; to: Point}[] {
  const result: {from: Point; to: Point}[] = []
  for (let index = 0; index + 3 < route.length; index += 3) {
    const [p0, p1, p2, p3] = route.slice(index, index + 4) as [Point, Point, Point, Point]
    const length = Math.hypot(p3.x - p0.x, p3.y - p0.y)
    if (length < 1) continue
    const off = (point: Point) => Math.abs((point.x - p0.x) * (p3.y - p0.y) - (point.y - p0.y) * (p3.x - p0.x)) / length
    if (off(p1) > 0.01 || off(p2) > 0.01) continue
    result.push({from: p0, to: p3})
  }
  return result
}
