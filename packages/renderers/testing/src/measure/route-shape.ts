// The shape of each routed link, read from its path data: straight runs across or along the page joined by quarter turns.
import type {RouteShape} from '../types.js'
import {halfTurnDegrees, routeShapeLimits} from './route-craft/constants.js'
import {distance, pathCubics, type Cubic, type Point} from './route-shape/path.js'
export {pathCubics} from './route-shape/path.js'

/** One stretch of a route as drafted: a straight run, or a turn with its radius, how far it turns and whether it is round. */
type Stretch =
  | {kind: 'straight'; from: Point; to: Point; length: number}
  | {kind: 'turn'; from: Point; to: Point; radius: number; degrees: number; quarter: boolean; cubic: Cubic}

/** How far a handle lies off the line between a cubic's ends. */
function offLine(point: Point, a: Point, b: Point): number {
  const length = distance(a, b)
  return length ? Math.abs((point.x - a.x) * (b.y - a.y) - (point.y - a.y) * (b.x - a.x)) / length : distance(point, a)
}

/** Whether a direction runs across or along the page, within the limit's angle. */
function squareToPage(from: Point, to: Point): boolean {
  const dx = Math.abs(to.x - from.x),
    dy = Math.abs(to.y - from.y)
  const off = Math.min(dx, dy)
  // Off square by too little to see (a sliver across a sub-pixel offset), or by a small enough angle.
  return off <= routeShapeLimits.unseen || off <= Math.max(dx, dy) * Math.tan((routeShapeLimits.squareDegrees * Math.PI) / halfTurnDegrees)
}

/** The direction a cubic leaves `end` along: its first handle that isn't on the end. */
function tangent(end: Point, ...handles: Point[]): Point {
  return handles.find(point => distance(point, end) > routeShapeLimits.tolerance) ?? end
}

/** A cubic as a stretch: straight when its handles lie on its chord, else a turn, measured from its end tangents. */
function stretchOf([p0, p1, p2, p3]: Cubic): Stretch | undefined {
  const chord = distance(p0, p3)
  if (chord < routeShapeLimits.tolerance) return undefined
  if (offLine(p1, p0, p3) < routeShapeLimits.tolerance && offLine(p2, p0, p3) < routeShapeLimits.tolerance) {
    return {kind: 'straight', from: p0, to: p3, length: chord}
  }
  const leaving = tangent(p0, p1, p2, p3),
    arriving = tangent(p3, p2, p1, p0)
  const d0 = {x: leaving.x - p0.x, y: leaving.y - p0.y},
    d1 = {x: p3.x - arriving.x, y: p3.y - arriving.y}
  const cos = (d0.x * d1.x + d0.y * d1.y) / (Math.hypot(d0.x, d0.y) * Math.hypot(d1.x, d1.y) || 1)
  const degrees = (Math.acos(Math.max(-1, Math.min(1, cos))) * halfTurnDegrees) / Math.PI
  // A quarter circle leaves square to the page and arrives square to it the other way, as far across as along, its
  // handles reaching their share of its radius. Read from its ends and handles, so a turn of a fraction of a unit,
  // whose handles' rounding hides its angle, reads as what it is.
  const dx = Math.abs(p3.x - p0.x),
    dy = Math.abs(p3.y - p0.y)
  const radius = (dx + dy) / 2
  const horizontal = (a: Point, b: Point) => Math.abs(b.x - a.x) >= Math.abs(b.y - a.y)
  const handles = [distance(p0, p1), distance(p2, p3)]
  const quarter =
    squareToPage(p0, leaving) &&
    squareToPage(arriving, p3) &&
    horizontal(p0, leaving) !== horizontal(arriving, p3) &&
    Math.abs(dx - dy) <= routeShapeLimits.radius &&
    handles.every(handle => Math.abs(handle - radius * routeShapeLimits.quarterHandle) <= routeShapeLimits.radius)
  return {kind: 'turn', from: p0, to: p3, radius, degrees, quarter, cubic: [p0, p1, p2, p3]}
}

/** The unit vector from `a` toward `b`. */
function unit(a: Point, b: Point): Point {
  const length = distance(a, b) || 1
  return {x: (b.x - a.x) / length, y: (b.y - a.y) / length}
}

/** One bend of a brief S, measured from the end where it runs square to the page (`square`, a unit vector along it). */
interface Bend {
  radius: number
  degrees: number
  circular: boolean
}

/**
 * A bend from `square` (a unit vector square to the page at one of its ends) as a circular arc: its radius and angle
 * from its chord (a circle tangent to `square` there), and whether its handles reach what a circular arc's do.
 */
function bendOf(turn: Extract<Stretch, {kind: 'turn'}>, square: Point): Bend {
  const [p0, p1, p2, p3] = turn.cubic
  const chord = {x: p3.x - p0.x, y: p3.y - p0.y}
  const along = Math.abs(chord.x * square.x + chord.y * square.y),
    across = Math.abs(chord.x * square.y - chord.y * square.x)
  const radius = across > 0 ? (along * along + across * across) / (2 * across) : Infinity
  const angle = 2 * Math.atan2(across, along)
  const reach = routeShapeLimits.arcHandle(angle) * radius
  const leeway = Math.max(routeShapeLimits.radius, reach * routeShapeLimits.briefLeeway)
  const circular = [distance(p0, p1), distance(p2, p3)].every(handle => Math.abs(handle - reach) <= leeway)
  return {radius, degrees: (angle * halfTurnDegrees) / Math.PI, circular}
}

/** A brief S found among a route's stretches: the stretches it spans, and whether it keeps within a brief S's bounds. */
interface Brief {
  /** The index of its first bend and of its last. */
  first: number
  last: number
  /** How far it shifts across and reaches along, and its slant's length, rounded; set only where it isn't brief. */
  swoop?: {shift: number; extent: number; slant: number}
}

/**
 * The brief S starting at `index`, if one does: a bend leaving square to the page and turning less than a quarter, a
 * straight slant (or none), and a bend of the same radius and angle back to the same direction. It keeps within a
 * brief S's bounds (the kit's `briefSpline`) when it shifts less than two standard turns, its bends are no wider than
 * a standard turn, its slant is at most `briefSlant` and it reaches no further along than two standard turns.
 */
function briefAt(parts: readonly Stretch[], index: number): Brief | undefined {
  const first = parts[index]
  if (first?.kind !== 'turn' || first.quarter) return undefined
  const [p0, p1] = first.cubic
  const leaving = unit(p0, p1)
  if (!squareToPage(p0, p1)) return undefined
  const middle = parts[index + 1]
  const slanted = middle?.kind === 'straight' && !squareToPage(middle.from, middle.to)
  const last = index + (slanted ? 2 : 1)
  const second = parts[last]
  if (second?.kind !== 'turn' || second.quarter) return undefined
  const [, , q2, q3] = second.cubic
  if (!squareToPage(q2, q3)) return undefined
  const arriving = unit(q2, q3)
  // The S runs on the way it came: an S, not a U or a turn.
  if (leaving.x * arriving.x + leaving.y * arriving.y < Math.cos((routeShapeLimits.degrees * Math.PI) / halfTurnDegrees)) return undefined
  const a = bendOf(first, leaving),
    b = bendOf(second, arriving)
  const {standardRadius, radius: leeway, degrees, briefLeeway, briefSlant} = routeShapeLimits
  const alike =
    a.circular &&
    b.circular &&
    Math.abs(a.degrees - b.degrees) <= Math.max(degrees, a.degrees * briefLeeway) &&
    Math.abs(a.radius - b.radius) <= Math.max(leeway, a.radius * briefLeeway)
  if (!alike || a.degrees >= halfTurnDegrees / 2) return undefined
  const span = {x: second.to.x - first.from.x, y: second.to.y - first.from.y}
  const extent = Math.abs(span.x * leaving.x + span.y * leaving.y),
    shift = Math.abs(span.x * leaving.y - span.y * leaving.x)
  const slant = slanted ? middle.length : 0
  const brief =
    shift < 2 * standardRadius &&
    Math.min(a.radius, b.radius) <= standardRadius + Math.max(leeway, standardRadius * briefLeeway) &&
    slant <= briefSlant &&
    extent <= 2 * standardRadius + leeway
  const round = (value: number) => Math.round(value * routeShapeLimits.precision) / routeShapeLimits.precision
  return brief ? {first: index, last} : {first: index, last, swoop: {shift: round(shift), extent: round(extent), slant: round(slant)}}
}

/**
 * How a route's path data breaks the kit's shape: every straight run across or along the page (horizontal or
 * vertical), every turn a quarter circle of `routeShapeLimits.standardRadius`, and a smaller turn only where it uses up
 * a short leg: it meets another turn directly, the route's start, or the straight lead-in into its arrowhead (at most
 * `routeShapeLimits.leadIn`). A corner with no turn is a kink. The one exception is a brief S (`briefAt`): a sideways
 * shift of less than two standard turns drawn as two matching bends and a short slant, reaching no further along than
 * two standard turns; one that reaches further, or slants longer, is a swoop. Undefined when it breaks nothing, or its
 * data isn't read (see `pathCubics`).
 */
export function routeShapeOf(id: string, d: string): RouteShape | undefined {
  const cubics = pathCubics(d)
  if (!cubics) return undefined
  const parts = cubics.flatMap(cubic => stretchOf(cubic) ?? [])
  const report: RouteShape = {id}
  const diagonal: number[] = [],
    curves: {degrees: number; radius: number}[] = [],
    radii: number[] = [],
    swoops: {shift: number; extent: number; slant: number}[] = []
  let kinks = 0
  const round = (value: number) => Math.round(value * routeShapeLimits.precision) / routeShapeLimits.precision
  const {standardRadius, radius: leeway, leadIn} = routeShapeLimits
  for (let index = 0; index < parts.length; index++) {
    const part = parts[index]
    if (!part) continue
    const before = parts[index - 1],
      after = parts[index + 1]
    const brief = briefAt(parts, index)
    if (brief) {
      if (brief.swoop) swoops.push(brief.swoop)
      index = brief.last
      continue
    }
    if (part.kind === 'straight') {
      if (!squareToPage(part.from, part.to)) diagonal.push(round(part.length))
      // Two straight runs meeting at an angle: a corner drawn without a turn.
      if (after?.kind === 'straight' && !sameWay(part, after)) kinks++
      continue
    }
    if (!part.quarter) {
      curves.push({degrees: round(part.degrees), radius: round(part.radius)})
      continue
    }
    if (part.radius > standardRadius + leeway) radii.push(round(part.radius))
    if (part.radius >= standardRadius - leeway) continue
    const meetsTurn = before?.kind === 'turn' || after?.kind === 'turn'
    const meetsLead = after?.kind === 'straight' && index + 2 === parts.length && after.length <= leadIn
    if (!meetsTurn && index > 0 && index + 1 < parts.length && !meetsLead) radii.push(round(part.radius))
  }
  if (diagonal.length) report.diagonal = diagonal
  if (curves.length) report.curves = curves
  if (radii.length) report.radii = radii
  if (swoops.length) report.swoops = swoops
  if (kinks) report.kinks = kinks
  return Object.keys(report).length > 1 ? report : undefined
}

/** Whether two straight runs head the same way, one continuing the other. */
function sameWay(a: {from: Point; to: Point}, b: {from: Point; to: Point}): boolean {
  const ax = a.to.x - a.from.x,
    ay = a.to.y - a.from.y,
    bx = b.to.x - b.from.x,
    by = b.to.y - b.from.y
  const cross = Math.abs(ax * by - ay * bx) / (Math.hypot(ax, ay) * Math.hypot(bx, by) || 1)
  return cross <= Math.sin((routeShapeLimits.degrees * Math.PI) / halfTurnDegrees) && ax * bx + ay * by > 0
}
