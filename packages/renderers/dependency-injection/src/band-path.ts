// A lifetime bands arrow drawn from its runs (`BandGeometry`), between the two states a transition moves it through.
import {arrowHeadLength, routeRadius, type Point} from '@githubnext/projections-renderer-kit'
import type {BandGeometry} from './band-routes.js'
import {routeEpsilon} from './constants.js'

/** A routed arrow: its path to the head's base, its ends, and where a mark on it (a captive dependency's) sits. */
export interface BandRoute {
  d: string
  start: Point
  base: Point
  end: Point
  mark: Point
}

/** How far each of an arrow's ends has gone between its two states: its source's, its target's and its corridor's. */
export interface BandProgress {
  from: number
  to: number
  corridor: number
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const round = (value: number) => Math.round(value / routeEpsilon) / (1 / routeEpsilon)

/** An axis-aligned polyline with rounded corners, each as round as the kit's routes where its runs leave room. */
export function roundedPath(points: readonly Point[]): string {
  const kept = points.filter((point, index) => {
    const previous = points[index - 1]
    return !previous || Math.hypot(point.x - previous.x, point.y - previous.y) > routeEpsilon
  })
  const [first, ...rest] = kept
  if (!first) return ''
  const parts = [`M${round(first.x)},${round(first.y)}`]
  for (let index = 1; index < kept.length - 1; index++) {
    parts.push(...corner(kept[index - 1] ?? first, kept[index] ?? first, kept[index + 1] ?? first))
  }
  const last = rest.at(-1) ?? first
  parts.push(`L${round(last.x)},${round(last.y)}`)
  return parts.join(' ')
}

/** The path commands that turn at `at`, from `previous` toward `next`: a line to the turn and an arc round it. */
function corner(previous: Point, at: Point, next: Point): string[] {
  const into = Math.hypot(at.x - previous.x, at.y - previous.y)
  const out = Math.hypot(next.x - at.x, next.y - at.y)
  const radius = Math.min(routeRadius, into / 2, out / 2)
  const din = {x: (at.x - previous.x) / into, y: (at.y - previous.y) / into}
  const dout = {x: (next.x - at.x) / out, y: (next.y - at.y) / out}
  const cross = din.x * dout.y - din.y * dout.x
  // Straight on, or too short to round: the line runs through it.
  if (Math.abs(cross) < routeEpsilon || radius < routeEpsilon) return [`L${round(at.x)},${round(at.y)}`]
  return [
    `L${round(at.x - din.x * radius)},${round(at.y - din.y * radius)}`,
    `A${round(radius)},${round(radius)} 0 0 ${cross > 0 ? 1 : 0} ${round(at.x + dout.x * radius)},${round(at.y + dout.y * radius)}`,
  ]
}

/**
 * A link's route `t` of the way between two states' runs (`first`, then `second`; one alone when only one draws it): its
 * source end and trunk follow its source card, its arrival lane and port its target, its corridor `t.corridor`.
 */
export function bandRoute(
  first: BandGeometry | undefined,
  second: BandGeometry | undefined,
  t: BandProgress = {from: 0, to: 0, corridor: 0},
): BandRoute {
  const a = first ?? second
  if (!a) return {d: '', start: {x: 0, y: 0}, base: {x: 0, y: 0}, end: {x: 0, y: 0}, mark: {x: 0, y: 0}}
  const b = second?.kind === a.kind ? second : a
  const start = {x: a.start.x, y: lerp(a.start.y, b.start.y, t.from)}
  const endY = lerp(a.endY, b.endY, t.to)
  const end = {x: a.tipX, y: endY}
  const base = {x: a.tipX - arrowHeadLength, y: endY}
  if (a.kind === 'adjacent' || b.kind === 'adjacent') {
    // Level with its source, the lane's corners meet and the route is straight; the mark stays on the lane.
    const x = lerp(a.kind === 'adjacent' ? a.lane : a.out, b.kind === 'adjacent' ? b.lane : b.out, t.from)
    return {d: roundedPath([start, {x, y: start.y}, {x, y: endY}, base]), start, base, end, mark: {x, y: (start.y + endY) / 2}}
  }
  const out = lerp(a.out, b.out, t.from)
  const corridor = lerp(a.corridor, b.corridor, t.corridor)
  const into = lerp(a.into, b.into, t.to)
  return {
    d: roundedPath([start, {x: out, y: start.y}, {x: out, y: corridor}, {x: into, y: corridor}, {x: into, y: endY}, base]),
    start,
    base,
    end,
    mark: {x: (out + into) / 2, y: corridor},
  }
}
