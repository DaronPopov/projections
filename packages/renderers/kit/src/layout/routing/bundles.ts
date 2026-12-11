// Runs lying on one another in a shared gap: each bundle (routes leaving one port the same way) on its own track.
import {polylineCrossings} from '../../routes/crossings.js'
import {routeRadius} from '../../routes/s-bend.js'
import {trackSpacing} from '../../routes/tracks.js'
import {sampleSpline, type Spline} from '../../splines.js'
import type {Point} from '../../edge-arrows.js'
import {compareIds} from '../model.js'
import type {RoutingContext, Segment} from './context.js'
import {build} from './build.js'
import {restoreRun, type Run} from './runs.js'
import {pixelTolerance} from '../../constants.js'

/**
 * Puts each bundle of a group of overlapping runs on its own track, `trackSpacing` apart, in the order that crosses
 * least; records how much wider the gap must grow (`crowding`) when the tracks don't fit.
 */
export function separateBundles(ctx: RoutingContext, all: readonly Segment[], runs: ReadonlyMap<Segment, Run>, group: Segment[]): void {
  const {along, across} = ctx
  // Routes leaving one port the same way are one bundle: a trunk on one track, parting as each turns to its target.
  const bundles = new Map<string, Segment[]>()
  for (const segment of group) {
    const id = `${segment.start.x.toFixed(1)},${segment.start.y.toFixed(1)},${runs.get(segment)!.sign}`
    bundles.set(id, [...(bundles.get(id) ?? []), segment])
  }
  if (bundles.size < 2) return
  // Where every member's run keeps full turns, and the room its tracks need side by side; the gap grows if short.
  const lowest = Math.max(...group.map(segment => along(segment.start) + segment.band![0] + routeRadius))
  const highest = Math.min(...group.map(segment => along(segment.start) + segment.band![1] - routeRadius))
  const need = (bundles.size - 1) * trackSpacing
  ctx.crowding = Math.max(ctx.crowding, need - (highest - lowest))
  // A bundle heading one way crosses the other's first leg unless the later-leaving one turns first.
  const key = (bundle: Segment[]) => {
    const run = runs.get(bundle[0]!)!
    return [run.sign > 0 ? 0 : 1, run.sign > 0 ? -across(bundle[0]!.start) : across(bundle[0]!.start)] as const
  }
  const order = [...bundles.values()].toSorted((a, b) => key(a)[0] - key(b)[0] || key(a)[1] - key(b)[1] || compareIds(a[0]!.key, b[0]!.key))
  const mean = group.reduce((sum, segment) => sum + runs.get(segment)!.along, 0) / group.length
  const middle = highest - lowest >= need ? Math.max(lowest + need / 2, Math.min(highest - need / 2, mean)) : (lowest + highest) / 2
  // A bundle whose port also launches a route through a corridor (which jogs where it must) stays on that jog, so the
  // two leave as one trunk; the others take tracks either side of it.
  const anchors = new Map(
    order.flatMap(bundle => {
      const anchor = bundle[0] && anchorOf(ctx, all, bundle[0])
      return anchor === undefined ? [] : [[bundle, anchor] as const]
    }),
  )
  const centreFor = () => {
    const anchored = order.findIndex(bundle => anchors.has(bundle))
    const anchor = anchors.get(order[anchored] ?? [])
    if (anchors.size !== 1 || anchor === undefined) return middle
    const centre = anchor - (anchored - (order.length - 1) / 2) * trackSpacing
    return centre - need / 2 >= lowest - 0.01 && centre + need / 2 <= highest + 0.01 ? centre : middle
  }
  // The route each segment was last built for here (see `place`).
  const built = new WeakMap<Segment, Segment['route']>()
  const place = () => {
    const centre = centreFor()
    for (const [index, bundle] of order.entries()) {
      for (const segment of bundle) {
        const run = centre + (index - (order.length - 1) / 2) * trackSpacing - along(segment.start)
        // A route already built for its run stays as it is: only the bundles that moved are built again.
        if (segment.run === run && segment.route && built.get(segment) === segment.route) continue
        segment.run = run
        build(ctx, segment)
        built.set(segment, segment.route)
      }
    }
  }
  const related = relatedCrossings(ctx, all, group)
  const saved = new Map(group.map(segment => [segment, segment.run]))
  const relatedBefore = related()
  place()
  let best = bundleCrossings(order)
  // Neighbouring swaps until none helps; a very large bundle of runs keeps the rule's order.
  for (let round = 0; round < Math.min(order.length, 4) && best > 0 && order.length <= 16; round++) {
    let improved = false
    for (let index = 0; index + 1 < order.length; index++) {
      ;[order[index], order[index + 1]] = [order[index + 1]!, order[index]!]
      place()
      const count = bundleCrossings(order)
      if (count < best) {
        best = count
        improved = true
      } else {
        ;[order[index], order[index + 1]] = [order[index + 1]!, order[index]!]
        place()
      }
    }
    if (!improved) break
  }
  // Runs drawn differently (a removed route and a plain one) stay apart even across a crossing: on one another, the
  // one painted under is hidden. Runs drawn alike go back if parting them crosses more.
  const drawnAlike = new Set(group.map(segment => segment.bundle ?? '')).size < 2
  if (drawnAlike && related() > relatedBefore) for (const [segment, run] of saved) restoreRun(ctx, segment, run)
}

// Routes are counted again after every swap, most of them unchanged: their samples and crossings are kept while they live.
const samplesOf = new WeakMap<Spline, {points: Point[]; box: readonly [number, number, number, number]}>()
const crossingsOf = new WeakMap<Spline, WeakMap<Spline, Map<string, Point[]>>>()

/** A route's samples and their bounds, kept while it lives. */
function sampled(route: Spline): {points: Point[]; box: readonly [number, number, number, number]} {
  let value = samplesOf.get(route)
  if (!value) {
    const points = sampleSpline(route, 8)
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
  if (!found) answers.set(key, (found = polylineCrossings(sampled(a).points, sampled(b).points, shared, 6)))
  return found
}

/** Distinct places where the bundles' routes cross: a trunk crossing a bundle's run is one crossing, not one per route pair. */
function bundleCrossings(order: readonly Segment[][]): number {
  const routed = order.map(bundle => bundle.flatMap(segment => (segment.route ? [{segment, route: segment.route}] : [])))
  const places = new Set<string>()
  // Routes into one card or out of one must never cross: any such crossing outweighs every other.
  let converging = 0
  for (const [i, first] of routed.entries()) {
    for (const second of routed.slice(i + 1)) {
      for (const a of first) {
        for (const b of second) {
          const p = sampled(a.route).box,
            q = sampled(b.route).box
          if (p[1] < q[0] || q[1] < p[0] || p[3] < q[2] || q[3] < p[2]) continue
          const [from, to] = [a.segment.from === b.segment.from, a.segment.to === b.segment.to]
          const ends = [a.segment.end, b.segment.end].filter((point): point is Point => point !== undefined)
          const found = crossingsBetween(a.route, b.route, [...(from ? [a.segment.start] : []), ...(to ? ends : [])])
          if (found.length && (to || from)) converging++
          for (const point of found) places.add(`${Math.round(point.x / 4)},${Math.round(point.y / 4)}`)
        }
      }
    }
  }
  return places.size + converging * 1000
}

/** Crossings with the routes that share an end with the group's, before it moves: placing it must not add any. */
function relatedCrossings(ctx: RoutingContext, all: readonly Segment[], group: readonly Segment[]): () => number {
  const outside = (segment: Segment) =>
    all.filter(other => !group.includes(other) && other.route && (other.to === segment.to || other.from === segment.from))
  return () =>
    group.reduce(
      (count, segment) =>
        count +
        outside(segment).filter(other =>
          ctx.quickCross(
            segment.route!,
            other.route!,
            [segment.end!, other.end!, ...(other.from === segment.from ? [segment.start] : [])],
            6,
          ),
        ).length,
      0,
    )
}

/** Where a route through a corridor from the same port as `segment` first runs across: the jog its trunk keeps. */
function anchorOf(ctx: RoutingContext, all: readonly Segment[], segment: Segment): number | undefined {
  const heading = (route: Segment) => (route.end ? Math.sign(ctx.across(route.end) - ctx.across(route.start)) : NaN)
  const corridor = all.find(
    other =>
      other !== segment &&
      !other.band &&
      Math.hypot(other.start.x - segment.start.x, other.start.y - segment.start.y) < pixelTolerance &&
      heading(other) === heading(segment),
  )
  return corridor?.route ? ctx.crossRuns(corridor.route)[0]?.along : undefined
}
