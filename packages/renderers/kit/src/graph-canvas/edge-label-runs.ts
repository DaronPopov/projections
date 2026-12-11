// Edge labels (design study, #739): the places on a route a label may take, from the middle of its straight runs out.
import type {Point} from '../edge-arrows.js'
import {sampleSpline, type Spline} from '../splines.js'
import {edgeLabelMetrics, layoutEpsilon} from '../constants.js'

/** A straight stretch of a route: where it starts, which way it runs, and how long it is. */
export interface StraightRun {
  from: Point
  direction: Point
  length: number
}

/** A route's cubics, each its start, its two handles and its end. */
function cubics(route: Spline): [Point, Point, Point, Point][] {
  const {cubicStride} = edgeLabelMetrics
  const result: [Point, Point, Point, Point][] = []
  for (let index = 0; index + cubicStride < route.length; index += cubicStride) {
    const [p0, c1, c2, p1] = route.slice(index, index + cubicStride + 1)
    if (p0 && c1 && c2 && p1) result.push([p0, c1, c2, p1])
  }
  return result
}

/**
 * A route's straight runs, longest first: each cubic whose handles lie on its chord is straight, and consecutive ones
 * running the same way form one run.
 */
export function straightRuns(route: Spline): StraightRun[] {
  const runs: StraightRun[] = []
  const {straightTolerance, sameDirection} = edgeLabelMetrics
  for (const [p0, c1, c2, p1] of cubics(route)) {
    const length = Math.hypot(p1.x - p0.x, p1.y - p0.y)
    if (length < layoutEpsilon) continue
    const direction = {x: (p1.x - p0.x) / length, y: (p1.y - p0.y) / length}
    const offChord = (point: Point) => Math.abs((point.x - p0.x) * direction.y - (point.y - p0.y) * direction.x)
    if (offChord(c1) > straightTolerance || offChord(c2) > straightTolerance) continue
    const last = runs.at(-1)
    const end = last && {x: last.from.x + last.direction.x * last.length, y: last.from.y + last.direction.y * last.length}
    const continues =
      last &&
      end &&
      Math.hypot(end.x - p0.x, end.y - p0.y) < straightTolerance &&
      last.direction.x * direction.x + last.direction.y * direction.y > sameDirection
    if (continues) last.length += length
    else runs.push({from: p0, direction, length})
  }
  return runs.toSorted((a, b) => b.length - a.length)
}

/** The centres a box may take on a straight run: from its middle sliding outward, clear of its ends. */
function runCentres(run: StraightRun, size: {width: number; height: number}): Point[] {
  const {endClearance, slide} = edgeLabelMetrics
  const extent = Math.abs(run.direction.x) * size.width + Math.abs(run.direction.y) * size.height
  const play = (run.length - extent) / 2 - endClearance
  if (play < 0) return []
  const middle = run.length / 2
  const offsets = [0]
  for (let step = slide; step <= play; step += slide) offsets.push(step, -step)
  return offsets.map(offset => ({x: run.from.x + run.direction.x * (middle + offset), y: run.from.y + run.direction.y * (middle + offset)}))
}

/**
 * The centres a box may take on a route with no straight run long enough (an S-bend): points along it, from its middle
 * outward, at least the box's half-diagonal and `edgeLabelMetrics.endClearance` from its ends.
 */
function curveCentres(route: Spline, size: {width: number; height: number}): Point[] {
  const {endClearance, slide} = edgeLabelMetrics
  const points = sampleSpline(route, slide)
  const along = [0]
  for (let index = 1; index < points.length; index++) {
    const a = points[index - 1],
      b = points[index]
    along.push((along.at(-1) ?? 0) + (a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0))
  }
  const total = along.at(-1) ?? 0
  const reach = Math.hypot(size.width, size.height) / 2 + endClearance
  return points
    .map((point, index) => ({point, at: along[index] ?? 0}))
    .filter(({at}) => at >= reach && at <= total - reach)
    .toSorted((a, b) => Math.abs(a.at - total / 2) - Math.abs(b.at - total / 2))
    .map(({point}) => point)
}

/**
 * The centres a box may take on a route: its straight runs first, longest first, from each one's middle outward; then,
 * on a route with no straight run long enough, points along its curve from its middle outward.
 */
export function centres(route: Spline, size: {width: number; height: number}): Point[] {
  const straight = straightRuns(route).flatMap(run => runCentres(run, size))
  return straight.length ? straight : curveCentres(route, size)
}

/**
 * A route back from its path data, for a renderer that keeps only the path (`BoxEdge.d`): the chain `splinePath`
 * writes (`M` then `C`s); `undefined` for any other path.
 */
export function pathSpline(d: string): Spline | undefined {
  if (!/^\s*M[\d\s,.eE+-]+(?:C[\d\s,.eE+-]+)*$/u.test(d)) return undefined
  const numbers = (d.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/giu) ?? []).map(Number)
  const points: Point[] = []
  for (let index = 0; index + 1 < numbers.length; index += 2) {
    const [x, y] = numbers.slice(index, index + 2)
    if (x !== undefined && y !== undefined) points.push({x, y})
  }
  const {cubicStride} = edgeLabelMetrics
  return points.length > cubicStride && (points.length - 1) % cubicStride === 0 ? points : undefined
}
