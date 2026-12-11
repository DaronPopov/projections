// Scoring a corridor route: an S into a corridor, along it and an S into the port, against the routes already in place.
import {routeRadius} from '../../routes/s-bend.js'
import {smoothRoute} from '../../routes/smooth.js'
import {trackSpacing} from '../../routes/tracks.js'
import type {Point} from '../../edge-arrows.js'
import type {Spline} from '../../splines.js'
import {straightRuns} from '../geometry.js'
import type {RoutingContext, Segment} from './context.js'
import {drawnAlikeSomewhere} from './drawn.js'
import {samePoint} from '../../tolerance.js'

/**
 * How a corridor route scores, each criterion outweighing every later one (lowest best): crossings of routes drawn alike
 * in either mode (one line crossing itself), lanes or runs on routes drawn differently (a hidden line), other crossings
 * (both lines still in sight), runs it crowds, then its length off the straightest course.
 */
export type Score = readonly [alike: number, hidden: number, crossings: number, close: number, length: number]

/** Whether `a` scores better (lower) than `b`; than no score at all, always. Lengths within `slack` are alike. */
export function better(a: Score, b: Score | undefined, slack = 0): boolean {
  if (!b) return true
  for (const [index, value] of a.entries()) {
    const other = b[index] ?? 0
    if (index === 4) return value < other - slack
    if (value !== other) return value < other
  }
  return false
}

/** One corridor route tried, and how it scored. */
export interface Attempt {
  route: Spline
  score: Score
  close: number
  /** Lanes of routes drawn differently that this one's lane lies on (see `corridorAttempt`). */
  hidden: number
  value: number
  crossings: number
}

/** Corridor routes for one segment along the corridor at `value`, turning at `jog` and `turn`, scored. */
export function corridorAttempt(ctx: RoutingContext, segment: Segment, own: readonly string[], first: number, last: number, end: Point) {
  const {across, at, axis, clear, crossRuns, quickCross} = ctx
  const start = segment.start
  // Routes sharing an end with this one, with their routes and ends.
  const others = ctx
    .sharingAnEnd(segment)
    .flatMap(other => (other !== segment && other.route && other.end ? [{segment: other, route: other.route, end: other.end}] : []))
  // Other routes' runs across the layers, which this one's runs keep a track away from; except, before the next layer,
  // those of routes leaving this one's port (drawn alike, as ports are), which leave the same way as one trunk.
  const firstFace = ctx.firstGap(segment.from)
  const runs = ctx.all().flatMap(other => {
    if (other === segment || !other.route) return []
    const mate = samePoint(other.start, start)
    return crossRuns(other.route).map(run => ({
      ...run,
      trunk: mate && run.along < firstFace ? Math.sign((run.low + run.high) / 2 - across(start)) : 0,
    }))
  })
  const crowded = (position: number, from: number, to: number) =>
    runs.filter(
      run =>
        (run.trunk === 0 || run.trunk !== Math.sign(to - from) || from !== across(start)) &&
        Math.abs(run.along - position) < trackSpacing - 0.01 &&
        Math.min(run.high, Math.max(from, to)) - Math.max(run.low, Math.min(from, to)) > 2,
    ).length
  // Lanes along the axis of routes drawn differently: a lane on one of them hides one line under the other.
  const lanes = ctx.all().flatMap(other =>
    other !== segment && other.route && (other.bundle ?? '') !== (segment.bundle ?? '')
      ? straightRuns(other.route)
          .filter(run => Math.abs(across(run.to) - across(run.from)) < 0.01)
          .map(run => ({
            across: across(run.from),
            low: Math.min(ctx.along(run.from), ctx.along(run.to)),
            high: Math.max(ctx.along(run.from), ctx.along(run.to)),
          }))
      : [],
  )
  const hides = (value: number, from: number, to: number) =>
    lanes.filter(lane => Math.abs(lane.across - value) < trackSpacing - 0.01 && Math.min(lane.high, to) - Math.max(lane.low, from) > 2)
      .length
  // Runs across the layers of routes drawn differently: a jog or turn within half a track of one runs on its course.
  const differentRuns = ctx
    .all()
    .flatMap(other => (other !== segment && other.route && (other.bundle ?? '') !== (segment.bundle ?? '') ? crossRuns(other.route) : []))
  const onRuns = (position: number, from: number, to: number) =>
    differentRuns.filter(
      run =>
        Math.abs(run.along - position) < trackSpacing / 2 &&
        Math.min(run.high, Math.max(from, to)) - Math.max(run.low, Math.min(from, to)) > 2,
    ).length
  // An attempt that can't score below `beat` (the best so far) is dropped as soon as that is certain: crossings only add,
  // so counting stops at the first one too many. One the polish budget runs out on (`RoutingContext.polishing`) is
  // dropped too: around a hub it would test hundreds of routes more.
  const route = (value: number, jog: number, turn: number, beat?: Score): Attempt | undefined => {
    if (turn - jog < 2 * routeRadius) return undefined
    const course = [start, at(jog, across(start)), at(jog, value), at(turn, value), at(turn, across(end)), end]
    const smoothed = smoothRoute(course, axis, {lead: segment.lead})
    if (!smoothed || !clear(smoothed, own)) return undefined
    const close = crowded(jog, across(start), value) + crowded(turn, value, across(end))
    const hidden = hides(value, jog, turn) + onRuns(jog, across(start), value) + onRuns(turn, value, across(end))
    const length = Math.abs(value - across(start)) + Math.abs(value - across(end)) + Math.abs(jog - first) + Math.abs(turn - last)
    const scoreOf = (count: number, alike: number): Score => [alike, hidden, count, close, length]
    // Clear of rounding: only an attempt certain to lose is dropped (one that, crossing no more, still scores no better).
    const loses = (count: number, alike: number) => beat !== undefined && !better(scoreOf(count, alike), beat, -1)
    let crossings = 0,
      alikeCrossings = 0
    for (let index = 0; index < others.length; index++) {
      if (loses(crossings, alikeCrossings) || !ctx.polishing()) return undefined
      const other = others[index]
      if (!other) continue
      const fromHere = other.segment.from === segment.from
      if (quickCross(smoothed, other.route, [end, other.end, ...(fromHere ? [start] : [])], fromHere ? 6 : 3)) {
        crossings++
        if (drawnAlikeSomewhere(other.segment, segment)) alikeCrossings++
        // The next attempts, a corridor or turn away, most likely cross it too: tested first, they reach a count certain
        // to lose sooner. Order changes nothing else, as an attempt is dropped only when no order could save it.
        if (index) others.unshift(...others.splice(index, 1))
      }
    }
    if (loses(crossings, alikeCrossings)) return undefined
    return {route: smoothed, score: scoreOf(crossings, alikeCrossings), close, hidden, value, crossings}
  }
  return {route, crowded, hides, onRuns}
}
