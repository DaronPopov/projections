/**
 * The one shape every route the kit draws takes: straight runs, each across or along the page (horizontal or
 * vertical), joined by quarter-circle turns of `routeRadius`. A turn is smaller only where a leg beside it is too short
 * to hold it, and then it uses that leg up: it meets the next turn (half a leg two turns share, or more when the other
 * turn needs less), the route's start (all of the first leg), or the arrowhead's lead-in (all of the last leg but the
 * lead-in). No turn is wider than `routeRadius`. The one exception to square runs and quarter turns is a jog that
 * shifts the route sideways by less than two full turns need: a brief S (`briefSpline`), two bends of one radius joined
 * by a short slant, at most two full turns long along the route.
 */
import type {Point} from '../edge-arrows.js'
import {joinSplines, lineSpline, type Spline} from '../splines.js'
import {briefFitting, briefSpline, isBriefShift, type BriefShape} from './brief.js'
import {add} from './vector.js'
import {quarterTurnHandle, routeRadius, routeTolerance} from '../constants.js'

const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y)

/** The point `length` from `from` toward `to`. */
function toward(from: Point, to: Point, length: number): Point {
  const total = distance(from, to) || 1
  return {x: from.x + ((to.x - from.x) * length) / total, y: from.y + ((to.y - from.y) * length) / total}
}

/** Whether `b` lies on the line through `a` and `c` (a straight on, or a doubling back along it). */
const inLine = (a: Point, b: Point, c: Point) => Math.abs((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)) < routeTolerance

/** The last two points of a list, either undefined when it is shorter. */
function lastTwo(points: readonly Point[]): [Point | undefined, Point | undefined] {
  const count = points.length
  return [points[count - 2], points[count - 1]]
}

/** A polyline without repeated points and with its collinear runs merged. */
export function cleanPolyline(polyline: readonly Point[]): Point[] {
  const points: Point[] = []
  for (const point of polyline) {
    const [previous, last] = lastTwo(points)
    if (last && distance(last, point) < routeTolerance) continue
    if (previous && last && inLine(previous, last, point)) points[points.length - 1] = point
    else points.push(point)
  }
  return points
}

/** Whether a leg runs across or along the page: horizontal, vertical, or neither (diagonal). */
function legDirection(a: Point, b: Point): 'horizontal' | 'vertical' | 'diagonal' {
  if (Math.abs(b.y - a.y) < routeTolerance) return 'horizontal'
  if (Math.abs(b.x - a.x) < routeTolerance) return 'vertical'
  return 'diagonal'
}

/** Where a diagonal leg from `a` to `b` turns, leaving `a` horizontally or vertically. */
const elbow = (a: Point, b: Point, leaving: 'horizontal' | 'vertical'): Point =>
  leaving === 'horizontal' ? {x: b.x, y: a.y} : {x: a.x, y: b.y}

/**
 * A polyline whose every leg is horizontal or vertical: a diagonal leg becomes two, turning once, and leaves its start
 * the way the leg before it ran (so it adds one turn, not two), or, as the first leg, arrives the way the next leg
 * doesn't run; failing both, along its longer side first.
 */
export function orthogonalize(polyline: readonly Point[]): Point[] {
  const points = cleanPolyline(polyline)
  const result: Point[] = []
  points.forEach((b, index) => {
    const [before, a] = lastTwo(result)
    if (a && legDirection(a, b) === 'diagonal') {
      const next = points[index + 1]
      result.push(elbow(a, b, leavingOf(a, b, before && legDirection(before, a), next && legDirection(b, next))))
    }
    result.push(b)
  })
  return cleanPolyline(result)
}

/** Which way a diagonal leg leaves its start (see `orthogonalize`). */
function leavingOf(a: Point, b: Point, before: string | undefined, after: string | undefined): 'horizontal' | 'vertical' {
  if (before === 'horizontal' || before === 'vertical') return before
  // Arriving across the next leg, so the elbow and the corner after it are both turns.
  if (after === 'horizontal') return 'horizontal'
  if (after === 'vertical') return 'vertical'
  return Math.abs(b.x - a.x) >= Math.abs(b.y - a.y) ? 'horizontal' : 'vertical'
}

/**
 * The radius of each corner of an orthogonal polyline (one per point; 0 at its ends): `routeRadius`, or as much as its
 * legs allow, shared as evenly as they let. The first leg is its corner's alone, the last is its corner's less the
 * `lead` that runs straight into the arrowhead, and a leg between two corners is shared: the corner that needs less
 * takes it and the other the rest, or each half when both need more. Corners are settled least room first, so a
 * corner smaller than `routeRadius` always uses up a leg: it meets the next turn, the route's start or its lead-in.
 */
export function turnRadii(points: readonly Point[], lead = 0): number[] {
  const radii = points.map(() => 0)
  const last = points.length - 1
  // Each leg's length, by the index of the point it starts at.
  const legs = points.map((point, index) => {
    const next = points[index + 1]
    return next ? distance(point, next) : 0
  })
  const settled = new Set<number>()
  // A leg's room for a corner, its other end at `other`.
  const room = (leg: number, other: number) => {
    const length = legs[leg] ?? 0
    if (other === 0) return length
    if (other === last) return Math.max(0, length - lead)
    return settled.has(other) ? length - (radii[other] ?? 0) : length / 2
  }
  const cap = (index: number) => Math.max(0, Math.min(routeRadius, room(index - 1, index - 1), room(index, index + 1)))
  const corners = points.slice(1, -1).map((_, index) => index + 1)
  for (const _ of corners) {
    const open = corners.filter(index => !settled.has(index))
    const tightest = open.reduce((best, index) => (cap(index) < cap(best) ? index : best), open[0] ?? 0)
    radii[tightest] = cap(tightest)
    settled.add(tightest)
  }
  return radii
}

/** How an orthogonal route draws one jog as a brief S (see `briefJog`): where it starts and ends, and its shape. */
interface Jog {
  from: Point
  to: Point
  axis: Point
  side: Point
  shape: BriefShape
}

/** The unit vector from `a` toward `b`. */
function unit(a: Point, b: Point): Point {
  const length = distance(a, b) || 1
  return {x: (b.x - a.x) / length, y: (b.y - a.y) / length}
}

/**
 * The brief S that draws the jog at corners `index` and `index + 1`, or undefined where they aren't a brief jog: the
 * route runs one way into the first corner and on the same way out of the second, having shifted sideways by less
 * than two full turns need (`isBriefShift`). It is centred on the jog where the room each side allows (from `cursor`,
 * where the route's drawing has reached, to where the turn after the jog, or the lead-in, begins; and at most `room`
 * long), shifted along it where one side is short, its bends tightening only where both together are.
 */
function briefJog(
  points: readonly Point[],
  index: number,
  radii: readonly number[],
  cursor: Point,
  lead: number,
  room: number,
): Jog | undefined {
  const last = points.length - 1
  const previous = points[index - 1],
    corner = points[index],
    next = points[index + 1],
    after = points[index + 2]
  if (!previous || !corner || !next || !after || index + 1 >= last) return undefined
  const shift = distance(corner, next)
  const axis = unit(previous, corner),
    onward = unit(next, after)
  if (!isBriefShift(shift) || axis.x * onward.x + axis.y * onward.y < 1 - routeTolerance) return undefined
  const before = distance(cursor, corner),
    beyond = distance(next, after) - (index + 2 === last ? lead : (radii[index + 2] ?? 0))
  const shape = briefFitting(shift, Math.min(room, before + beyond))
  if (!shape) return undefined
  // Centred on the jog, moved along it only as far as one side's room needs.
  const back = Math.max(shape.extent - beyond, Math.min(before, shape.extent / 2))
  return {from: toward(corner, previous, back), to: add(next, axis, shape.extent - back), axis, side: unit(corner, next), shape}
}

/**
 * An orthogonal route through `polyline` as one chain of cubics: straight runs and quarter-circle turns of
 * `turnRadii`, its last leg running straight for at least `lead` into its end (the arrowhead's lead-in). Legs that
 * aren't horizontal or vertical are first made so (`orthogonalize`). A jog that shifts the route sideways by less than
 * two full turns need is a brief S (`briefSpline`), at most `briefRoom` long along the route, rather than two tiny
 * quarter turns.
 */
export function orthogonalSpline(
  polyline: readonly Point[],
  {lead = 0, briefRoom = Infinity}: {lead?: number; briefRoom?: number} = {},
): Spline {
  const points = orthogonalize(polyline)
  const [first] = points
  const end = points.at(-1)
  if (!first || !end) return []
  if (points.length === 1) return [first]
  const radii = turnRadii(points, lead)
  let spline: Spline = [first]
  let cursor = first
  const runTo = (point: Point) => {
    if (distance(cursor, point) > routeTolerance) spline = joinSplines(spline, lineSpline(cursor, point))
  }
  for (let index = 1; index < points.length - 1; index++) {
    const jog = briefJog(points, index, radii, cursor, lead, briefRoom)
    if (jog) {
      runTo(jog.from)
      spline = joinSplines(spline, briefSpline(jog.from, jog.axis, jog.side, jog.shape))
      cursor = spline.at(-1) ?? jog.to
      index++
      continue
    }
    const corner = points[index],
      previous = points[index - 1],
      next = points[index + 1],
      radius = radii[index] ?? 0
    if (!corner || !previous || !next) continue
    const enter = toward(corner, previous, radius),
      leave = toward(corner, next, radius)
    runTo(enter)
    if (radius > routeTolerance) {
      const handle = radius * quarterTurnHandle
      spline = joinSplines(spline, [enter, toward(enter, corner, handle), toward(leave, corner, handle), leave])
    }
    cursor = leave
  }
  return distance(cursor, end) > routeTolerance || spline.length === 1 ? joinSplines(spline, lineSpline(cursor, end)) : spline
}
