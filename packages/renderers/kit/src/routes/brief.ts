/**
 * A brief diagonal S: how a route shifts sideways by less than two full turns need (`2 × routeRadius`). Two bends of
 * one radius, each turning less than a quarter, joined by a short straight slant, instead of two tiny quarter turns.
 * Its length along the route depends on the shift alone (at most two full turns' worth, `2 × routeRadius`), never on
 * the room around it, so a small shift in a tall gap stays brief rather than swooping across the gap.
 */
import type {Point} from '../edge-arrows.js'
import {joinSplines, lineSpline, type Spline} from '../splines.js'
import {add} from './vector.js'
import {arcHandle, briefFitSteps, briefSlantShare, routeRadius, routeTolerance} from '../constants.js'

/** A brief S's shape: its two bends' radius and turn, the slant between them, and how far it reaches along and across. */
export interface BriefShape {
  /** How far it shifts sideways, across the route's direction (unsigned). */
  shift: number
  /** Both bends' radius: `routeRadius`, or less where the room along the route is short (`briefFitting`). */
  radius: number
  /** How far each bend turns, in radians: less than a quarter (π/2). */
  angle: number
  /** The straight slant's length between the bends (0 when they meet). */
  slant: number
  /** How far it reaches along the route, from its first bend's start to its second's end. */
  extent: number
}

/** Whether a sideways shift is too small for two full turns, so it is drawn as a brief S. */
export const isBriefShift = (shift: number) => Math.abs(shift) > routeTolerance && Math.abs(shift) < 2 * routeRadius - routeTolerance

/**
 * The brief S shifting `shift` with bends of `radius` (at least half the shift): its slant covers
 * `briefSlantShare` of the shift less the shift's share of two full turns, and its bends the rest. As the shift nears
 * two full turns the slant shortens to nothing and the bends become quarter turns: the S two quarter turns draw.
 */
export function briefShape(shift: number, radius = routeRadius): BriefShape {
  const across = Math.abs(shift)
  const bent = Math.max(radius, across / 2)
  const slanted = briefSlantShare * across * Math.max(0, 1 - across / (2 * bent))
  const angle = Math.acos(Math.max(-1, 1 - (across - slanted) / (2 * bent)))
  const sin = Math.sin(angle)
  const slant = sin > routeTolerance ? slanted / sin : 0
  return {shift: across, radius: bent, angle, slant, extent: 2 * bent * sin + slant * Math.cos(angle)}
}

/**
 * The brief S shifting `shift` that fits in `room` along the route: bends of `routeRadius` where it fits, else the
 * largest radius that does; undefined when even bends of half the shift (two quarter turns meeting) don't fit, or the
 * shift isn't brief.
 */
export function briefFitting(shift: number, room: number): BriefShape | undefined {
  if (!isBriefShift(shift)) return undefined
  const full = briefShape(shift)
  if (full.extent <= room + routeTolerance) return full
  const across = Math.abs(shift)
  if (room < across) return undefined
  // A larger radius reaches further along, so halve the interval between the smallest (two quarter turns) and largest.
  let low = across / 2,
    high = routeRadius
  for (let step = 0; step < briefFitSteps; step++) {
    const middle = (low + high) / 2
    if (briefShape(across, middle).extent <= room) low = middle
    else high = middle
  }
  return briefShape(across, low)
}

/**
 * The brief S `shape` as cubics from `from`, leaving and arriving along `axis` (a unit vector) and shifting toward
 * `side` (a unit vector square to it): a bend, the slant, and a bend back, each bend a circular arc.
 */
export function briefSpline(from: Point, axis: Point, side: Point, shape: BriefShape): Spline {
  const {radius, angle, slant} = shape
  const handle = radius * arcHandle(angle)
  const heading = add({x: axis.x * Math.cos(angle), y: axis.y * Math.cos(angle)}, side, Math.sin(angle))
  const bend = (start: Point, leaving: Point, arriving: Point, end: Point): Spline => [
    start,
    add(start, leaving, handle),
    add(end, arriving, -handle),
    end,
  ]
  const reach = (start: Point) => add(add(start, axis, radius * Math.sin(angle)), side, radius * (1 - Math.cos(angle)))
  const slantFrom = reach(from)
  const slantTo = add(slantFrom, heading, slant)
  let spline = bend(from, axis, heading, slantFrom)
  if (slant > routeTolerance) spline = joinSplines(spline, lineSpline(slantFrom, slantTo))
  return joinSplines(spline, bend(slantTo, heading, axis, reach(slantTo)))
}
