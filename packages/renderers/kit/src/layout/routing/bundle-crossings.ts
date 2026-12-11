// Counting crossings while bundles of runs take their tracks (see `separateBundles`), within the pass's polish budget.
import {polylineCrossings} from '../../routes/crossings.js'
import {sampleSpline, type Spline} from '../../splines.js'
import type {Point} from '../../edge-arrows.js'
import {bundleCrossingCell, bundleCrossingRadius, bundleSampleSpacing, convergingCrossingWeight} from '../../constants.js'
import type {RoutingContext, Segment} from './context.js'

// Routes are counted again after every swap, most of them unchanged: their samples and crossings are kept while they live.
const samplesOf = new WeakMap<Spline, {points: Point[]; box: readonly [number, number, number, number]}>()
const crossingsOf = new WeakMap<Spline, WeakMap<Spline, Map<string, Point[]>>>()

/** A route's samples and their bounds, kept while it lives. */
function sampled(route: Spline): {points: Point[]; box: readonly [number, number, number, number]} {
  let value = samplesOf.get(route)
  if (!value) {
    const points = sampleSpline(route, bundleSampleSpacing)
    const xs = points.map(point => point.x),
      ys = points.map(point => point.y)
    samplesOf.set(route, (value = {points, box: [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]}))
  }
  return value
}

/** Where two routes cross, away from `shared` points (see `polylineCrossings`), kept while both live. */
function crossingsBetween(a: Spline, b: Spline, shared: readonly Point[]): Point[] {
  let pairs = crossingsOf.get(a)
  if (!pairs) crossingsOf.set(a, (pairs = new WeakMap<Spline, Map<string, Point[]>>()))
  let answers = pairs.get(b)
  if (!answers) pairs.set(b, (answers = new Map<string, Point[]>()))
  const key = shared.map(point => `${point.x},${point.y}`).join(';')
  let found = answers.get(key)
  if (!found) answers.set(key, (found = polylineCrossings(sampled(a).points, sampled(b).points, shared, bundleCrossingRadius)))
  return found
}

/**
 * Distinct places where the bundles' routes cross: a trunk crossing a bundle's run is one crossing, not one per route
 * pair. Undefined once the pass's polish budget is spent (`RoutingContext.polishing`).
 */
export function bundleCrossings(ctx: RoutingContext, order: readonly Segment[][]): number | undefined {
  const routed = order.map(bundle => bundle.flatMap(segment => (segment.route ? [{segment, route: segment.route}] : [])))
  const places = new Set<string>()
  // Routes into one card or out of one must never cross: any such crossing outweighs every other.
  let converging = 0
  for (const [i, first] of routed.entries()) {
    for (const second of routed.slice(i + 1)) {
      for (const a of first) {
        if (!ctx.polishing()) return undefined
        for (const b of second) {
          const p = sampled(a.route).box,
            q = sampled(b.route).box
          if (p[1] < q[0] || q[1] < p[0] || p[3] < q[2] || q[3] < p[2]) continue
          const [from, to] = [a.segment.from === b.segment.from, a.segment.to === b.segment.to]
          const ends = [a.segment.end, b.segment.end].filter((point): point is Point => point !== undefined)
          const found = crossingsBetween(a.route, b.route, [...(from ? [a.segment.start] : []), ...(to ? ends : [])])
          if (found.length && (to || from)) converging++
          for (const point of found) places.add(`${Math.round(point.x / bundleCrossingCell)},${Math.round(point.y / bundleCrossingCell)}`)
        }
      }
    }
  }
  return places.size + converging * convergingCrossingWeight
}

/**
 * Crossings with the routes that share an end with the group's, before it moves: placing it must not add any.
 * Undefined once the pass's polish budget is spent (`RoutingContext.polishing`).
 */
export function relatedCrossings(ctx: RoutingContext, all: readonly Segment[], group: readonly Segment[]): () => number | undefined {
  // Each route other than the group's that shares an end with `segment`, with its route.
  const outside = (segment: Segment) =>
    all.flatMap(other =>
      !group.includes(other) && other.route && (other.to === segment.to || other.from === segment.from)
        ? [{other, route: other.route}]
        : [],
    )
  return () => {
    let count = 0
    for (const segment of group) {
      if (!ctx.polishing()) return undefined
      const {route, end} = segment
      if (!route) continue
      for (const {other, route: theirs} of outside(segment)) {
        const ignored = [end, other.end, ...(other.from === segment.from ? [segment.start] : [])].filter(
          (point): point is Point => point !== undefined,
        )
        if (ctx.quickCross(route, theirs, ignored, bundleCrossingRadius)) count++
      }
    }
    return count
  }
}
