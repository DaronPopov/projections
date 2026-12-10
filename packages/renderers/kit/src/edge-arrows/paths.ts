// An orthogonal course drawn as every route is, ending at its arrowhead's base.
import {arrowHeadLength as edgeArrowHeadLength, arrowHeadReach} from '../arrowhead.js'
import type {Point} from '../edge-arrows.js'
import {orthogonalSpline} from '../routes/orthogonal.js'
import {routeRadius} from '../routes/s-bend.js'
import {splinePath, type Spline} from '../splines.js'

/** The straight run of the arrowhead's lead-in that is left before its base, where the drawn shaft ends. */
const leadToBase = arrowHeadReach - edgeArrowHeadLength

/**
 * An orthogonal course (its last point the arrowhead's tip) drawn as every route is (`orthogonalSpline`), ending at
 * `end`, the head's base on its last leg: the path `d`.
 */
export function roundedRoute(course: readonly Point[], end: Point): string {
  return splinePath(orthogonalSpline([...course.slice(0, -1), end], {lead: leadToBase}))
}

/**
 * An arrow along an orthogonal course whose last point is the arrowhead's tip: its path `d` (from the start to the
 * head's base, along the last leg), endpoints, and the route drawn (`spline`).
 */
export function courseArrow(course: readonly Point[]): {d: string; start: Point; base: Point; end: Point; spline: Spline} {
  const start = course[0]!,
    end = course.at(-1)!
  const before = course.findLast(point => Math.hypot(point.x - end.x, point.y - end.y) > 0) ?? start
  const length = Math.hypot(end.x - before.x, end.y - before.y) || 1
  const direction = {x: (end.x - before.x) / length, y: (end.y - before.y) / length}
  const base = {x: end.x - direction.x * edgeArrowHeadLength, y: end.y - direction.y * edgeArrowHeadLength}
  const spline = orthogonalSpline([...course.slice(0, -1), base], {lead: leadToBase})
  return {d: splinePath(spline), start, base, end, spline}
}

/** Where an arrow may leave or arrive on a card's box, and the direction it goes from there (out of the card). */
interface Contact {
  point: Point
  direction: Point
}

/**
 * The plainest orthogonal course from a source contact to a target contact, ignoring every card: straight out of the
 * source a turn's length, across to the line straight out of the target, and in along it with room for the head's
 * lead-in; of the two ways round (across first or along first), the shorter. Every course has one.
 */
export function elbowCourse(source: Contact, target: Contact): Point[] {
  const out = {x: source.point.x + source.direction.x * routeRadius, y: source.point.y + source.direction.y * routeRadius}
  const reach = routeRadius + arrowHeadReach
  const into = {x: target.point.x + target.direction.x * reach, y: target.point.y + target.direction.y * reach}
  const ways = [
    [source.point, out, {x: into.x, y: out.y}, into, target.point],
    [source.point, out, {x: out.x, y: into.y}, into, target.point],
  ]
  const length = (way: readonly Point[]) =>
    way.slice(1).reduce((sum, point, index) => sum + Math.hypot(point.x - way[index]!.x, point.y - way[index]!.y), 0)
  return ways.toSorted((a, b) => length(a) - length(b))[0]!
}
