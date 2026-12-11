// Where routes cross.
import type {Point} from '../edge-arrows.js'
import {sampleSpline, type Spline} from '../splines.js'
import {crossingWork} from './crossing-work.js'
import {contactCrossings, segmentMeeting, type Contact} from './segment-crossing.js'
import {crossingBoundsMargin, crossingChunk, crossingGroup, pixelTolerance} from '../constants.js'
import {samePoint} from '../tolerance.js'

/**
 * Where two routes cross: their sampled courses pass from one side of each
 * other to the other anywhere but within `ignore` of the given shared points
 * (a common source port, or the common target card they converge on). Routes
 * meeting at a point, or running together along a stretch, cross there once
 * if they leave on opposite sides from the ones they came from.
 */
export function routeCrossings(a: Spline, b: Spline, ignore: readonly Point[] = [], radius = 3): Point[] {
  return polylineCrossings(samplesOf(a), samplesOf(b), ignore, radius)
}

// Routes are compared many times while routing settles; their samples are kept while they live (routes are never mutated).
const sampled = new WeakMap<Spline, Point[]>()
function samplesOf(route: Spline): Point[] {
  let value = sampled.get(route)
  if (!value) sampled.set(route, (value = sampleSpline(route, 3)))
  return value
}

/** Distance from `point` to the segment from `a` to `b`. */
function segmentDistance(point: Point, a: Point, b: Point): number {
  const dx = b.x - a.x,
    dy = b.y - a.y
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1)))
  return Math.hypot(point.x - (a.x + dx * t), point.y - (a.y + dy * t))
}

/** A sampled route's segments in runs of `crossingChunk`, each with its bounds, and the bounds of the whole. */
interface Chunks {
  /** Each segment's bounds (from sample `i` to `i + 1`), four numbers apiece: left, right, top, bottom. */
  bounds: Float64Array
  runs: Run[]
  /** The runs in groups of `crossingGroup`, with the bounds of each group: long routes are mostly far from each other. */
  groups: {runs: Run[]; box: Box}[]
  box: Box
}
interface Run {
  from: number
  to: number
  box: Box
}
type Box = [left: number, right: number, top: number, bottom: number]
// Routes are tested against each other many times while routing settles: their chunks are kept while they live.
const chunked = new WeakMap<readonly Point[], Chunks>()

function chunksOf(points: readonly Point[]): Chunks {
  let value = chunked.get(points)
  if (value) return value
  const runs: Run[] = []
  const all: Box = [Infinity, -Infinity, Infinity, -Infinity]
  for (let from = 0; from + 1 < points.length; from += crossingChunk) {
    const to = Math.min(points.length - 1, from + crossingChunk)
    const box: Box = [Infinity, -Infinity, Infinity, -Infinity]
    for (let index = from; index <= to; index++) {
      const point = points[index]!
      if (point.x < box[0]) box[0] = point.x
      if (point.x > box[1]) box[1] = point.x
      if (point.y < box[2]) box[2] = point.y
      if (point.y > box[3]) box[3] = point.y
    }
    box[0] -= crossingBoundsMargin
    box[1] += crossingBoundsMargin
    box[2] -= crossingBoundsMargin
    box[3] += crossingBoundsMargin
    runs.push({from, to, box})
    all[0] = Math.min(all[0], box[0])
    all[1] = Math.max(all[1], box[1])
    all[2] = Math.min(all[2], box[2])
    all[3] = Math.max(all[3], box[3])
  }
  const groups: Chunks['groups'] = []
  for (let index = 0; index < runs.length; index += crossingGroup) {
    const members = runs.slice(index, index + crossingGroup)
    groups.push({
      runs: members,
      box: [
        Math.min(...members.map(run => run.box[0])),
        Math.max(...members.map(run => run.box[1])),
        Math.min(...members.map(run => run.box[2])),
        Math.max(...members.map(run => run.box[3])),
      ],
    })
  }
  const bounds = new Float64Array(Math.max(0, 4 * (points.length - 1)))
  for (let index = 0; index + 1 < points.length; index++) {
    const a = points[index]!,
      b = points[index + 1]!
    bounds[4 * index] = Math.min(a.x, b.x) - crossingBoundsMargin
    bounds[4 * index + 1] = Math.max(a.x, b.x) + crossingBoundsMargin
    bounds[4 * index + 2] = Math.min(a.y, b.y) - crossingBoundsMargin
    bounds[4 * index + 3] = Math.max(a.y, b.y) + crossingBoundsMargin
  }
  value = {bounds, runs, groups, box: all}
  chunked.set(points, value)
  return value
}

const apart = (a: Box, b: Box) => a[1] < b[0] || b[1] < a[0] || a[3] < b[2] || b[3] < a[2]

/** Where two sampled routes (see `sampleSpline`) cross, as `routeCrossings`. */
export function polylineCrossings(pa: readonly Point[], pb: readonly Point[], ignore: readonly Point[] = [], radius = 3): Point[] {
  return crossingsBetween(pa, pb, ignore, radius, false)
}

/** Whether two sampled routes cross anywhere (see `polylineCrossings`), stopping at the first crossing. */
export function polylinesCross(pa: readonly Point[], pb: readonly Point[], ignore: readonly Point[] = [], radius = 3): boolean {
  return crossingsBetween(pa, pb, ignore, radius, true).length > 0
}

function crossingsBetween(pa: readonly Point[], pb: readonly Point[], ignore: readonly Point[], radius: number, first: boolean): Point[] {
  const ca = chunksOf(pa),
    cb = chunksOf(pb)
  const result: Point[] = []
  const contacts: Contact[] = []
  // Routes whose bounds don't meet never cross.
  if (!ca.runs.length || !cb.runs.length || apart(ca.box, cb.box)) return result
  crossingWork.walked += pa.length + pb.length
  // Routes from one point (a trunk) or into one point run together at first (or last): no crossing there.
  const together = (a: readonly Point[], b: readonly Point[], reversed: boolean) => {
    // Both walk the same course from the shared point, so the nearest of `b`'s samples only moves forward.
    const at = (list: readonly Point[], index: number) => list[reversed ? list.length - 1 - index : index]!
    const distance = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.y - q.y)
    let count = 0,
      j = 0
    while (count < a.length) {
      const point = at(a, count)
      while (j + 1 < b.length && distance(at(b, j + 1), point) <= distance(at(b, j), point)) j++
      if (
        distance(at(b, j), point) >= pixelTolerance &&
        (j + 1 >= b.length || segmentDistance(point, at(b, j), at(b, j + 1)) >= pixelTolerance) &&
        (j === 0 || segmentDistance(point, at(b, j - 1), at(b, j)) >= pixelTolerance)
      ) {
        break
      }
      count++
    }
    return count
  }
  const same = (p?: Point, q?: Point) => !!p && !!q && samePoint(p, q)
  const [headA, headB] = same(pa[0], pb[0]) ? [together(pa, pb, false), together(pb, pa, false)] : [0, 0]
  const [tailA, tailB] = same(pa.at(-1), pb.at(-1)) ? [together(pa, pb, true), together(pb, pa, true)] : [0, 0]
  const shared = (list: readonly Point[], index: number, head: number, tail: number) => index < head || index + 1 >= list.length - tail
  const near = (point: Point) => {
    crossingWork.proximity++
    return ignore.some(at => Math.hypot(point.x - at.x, point.y - at.y) < radius)
  }
  // A group of `pa`'s runs is tested only against the groups of `pb` its bounds reach, a run only against their runs
  // its bounds reach, and each segment only against those its own bounds reach: the same pairs, in the same order, as
  // testing every segment against every run.
  const reach: Run[] = []
  for (const {runs, box: groupBox} of ca.groups) {
    if (apart(groupBox, cb.box)) continue
    const nearby = cb.groups.filter(other => !apart(groupBox, other.box))
    if (!nearby.length) continue
    for (const run of runs) {
      reach.length = 0
      for (const other of nearby) for (const candidate of other.runs) if (!apart(run.box, candidate.box)) reach.push(candidate)
      if (!reach.length) continue
      for (let i = run.from; i < run.to; i++) {
        if (shared(pa, i, headA, tailA)) continue
        const ax0 = ca.bounds[4 * i]!,
          ax1 = ca.bounds[4 * i + 1]!,
          ay0 = ca.bounds[4 * i + 2]!,
          ay1 = ca.bounds[4 * i + 3]!
        if (ax1 < cb.box[0] || ax0 > cb.box[1] || ay1 < cb.box[2] || ay0 > cb.box[3]) continue
        const a1 = pa[i]!,
          a2 = pa[i + 1]!
        for (const {from, to, box} of reach) {
          if (ax1 < box[0] || ax0 > box[1] || ay1 < box[2] || ay0 > box[3]) continue
          for (let j = from; j < to; j++) {
            if (ax1 < cb.bounds[4 * j]! || cb.bounds[4 * j + 1]! < ax0 || ay1 < cb.bounds[4 * j + 2]! || cb.bounds[4 * j + 3]! < ay0) {
              continue
            }
            if (shared(pb, j, headB, tailB)) continue
            crossingWork.compared++
            const b1 = pb[j]!,
              b2 = pb[j + 1]!
            const met = segmentMeeting(pa, i, pb, j, contacts)
            // Segments near an ignored point don't count; that is tested last, as crossings are rare and the test is not.
            if (met && !near(a1) && !near(a2) && !near(b1) && !near(b2)) {
              result.push(met)
              if (first) return result
            }
          }
        }
      }
    }
  }
  // Where the routes touch, at a point or along a stretch, they cross once if they part on opposite sides.
  result.push(...contactCrossings(pa, pb, contacts, near, first))
  return result
}

/** Whether two routes cross (see `routeCrossings`). */
export function routesCross(a: Spline, b: Spline, ignore: readonly Point[] = [], radius = 3): boolean {
  return polylinesCross(samplesOf(a), samplesOf(b), ignore, radius)
}
