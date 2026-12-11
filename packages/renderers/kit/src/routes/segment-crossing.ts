// Where two sampled routes' segments cross, or touch.
import type {Point} from '../edge-arrows.js'
import {layoutEpsilon, roundingEpsilon} from '../constants.js'

const cross = (o: Point, p: Point, q: Point) => (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x)
const dot = (o: Point, p: Point, q: Point) => (p.x - o.x) * (q.x - o.x) + (p.y - o.y) * (q.y - o.y)
const clamp = (value: number) => Math.max(0, Math.min(1, value))

/**
 * Where two routes touch without crossing properly: at a sample of one (or of both), or along a stretch they share. A
 * position along a route is a sample's index plus how far along the next segment it lies.
 */
export interface Contact {
  /** Where the contact starts and ends along the first route (equal for a single point). */
  from: number
  to: number
  /** Where the second route is at either end. */
  fromOnOther: number
  toOnOther: number
}

/**
 * Where segment `i` of `a` (from sample `i` to `i + 1`) crosses segment `j` of `b`, if it does properly: each passes
 * from one side of the other to the other, between their samples. Any other touch (a sample of one on the other, or a
 * stretch along one line) is added to `contacts`, as it crosses or not depending on where the routes go either side of
 * the whole point or stretch they share (see `contactCrossings`).
 */
export function segmentMeeting(a: readonly Point[], i: number, b: readonly Point[], j: number, contacts: Contact[]): Point | undefined {
  const a1 = a[i],
    a2 = a[i + 1],
    b1 = b[j],
    b2 = b[j + 1]
  if (!a1 || !a2 || !b1 || !b2) return undefined
  const la = (a2.x - a1.x) ** 2 + (a2.y - a1.y) ** 2,
    lb = (b2.x - b1.x) ** 2 + (b2.y - b1.y) ** 2
  const tiny = layoutEpsilon * Math.max(1, Math.sqrt(la * lb))
  const d1 = cross(b1, b2, a1),
    d2 = cross(b1, b2, a2)
  // Most pairs whose bounds meet don't: one lies wholly to one side of the other's line.
  if ((d1 > tiny && d2 > tiny) || (d1 < -tiny && d2 < -tiny)) return undefined
  const onB = (point: Point) => j + (lb ? clamp(dot(b1, b2, point) / lb) : 0)
  if (Math.abs(d1) <= tiny && Math.abs(d2) <= tiny) {
    // Collinear: the stretch of `a` that `b` overlaps, if any.
    if (!la) {
      // A repeated sample: the contact spans the whole (empty) segment, so it joins those either side.
      if (within(a1, b1, b2, lb)) record(contacts, i, i + 1, onB(a1), onB(a1))
      return undefined
    }
    const t1 = dot(a1, a2, b1) / la,
      t2 = dot(a1, a2, b2) / la
    const lo = Math.max(0, Math.min(t1, t2)),
      hi = Math.max(lo, Math.min(1, Math.max(t1, t2)))
    if (Math.min(1, Math.max(t1, t2)) < lo - roundingEpsilon) return undefined
    // Along one line, `b`'s position is in step with `a`'s.
    const onOther = (t: number) => j + (t2 === t1 ? 0 : clamp((t - t1) / (t2 - t1)))
    record(contacts, i + lo, i + hi, onOther(lo), onOther(hi))
    return undefined
  }
  const d3 = cross(a1, a2, b1),
    d4 = cross(a1, a2, b2)
  if ((d3 > tiny && d4 > tiny) || (d3 < -tiny && d4 < -tiny)) return undefined
  if (Math.abs(d1) > tiny && Math.abs(d2) > tiny && Math.abs(d3) > tiny && Math.abs(d4) > tiny) {
    const t = d1 / (d1 - d2)
    return {x: a1.x + (a2.x - a1.x) * t, y: a1.y + (a2.y - a1.y) * t}
  }
  // An end of one lies on the other (neither lies wholly to one side of the other's line, and they aren't collinear).
  if (Math.abs(d1) <= tiny) record(contacts, i, i, onB(a1), onB(a1))
  else if (Math.abs(d2) <= tiny) record(contacts, i + 1, i + 1, onB(a2), onB(a2))
  else {
    const t = i + (la ? clamp(dot(a1, a2, Math.abs(d3) <= tiny ? b1 : b2) / la) : 0),
      other = Math.abs(d3) <= tiny ? j : j + 1
    record(contacts, t, t, other, other)
  }
  return undefined
}

/**
 * Adds a contact, extending the last one instead where it continues it (contacts mostly come in order along `a`, and a
 * stretch the routes share meets one segment after another).
 */
function record(contacts: Contact[], from: number, to: number, fromOnOther: number, toOnOther: number): void {
  const last = contacts.at(-1)
  if (last && from >= last.from && from <= last.to + layoutEpsilon) {
    if (to > last.to) {
      last.to = to
      last.toOnOther = toOnOther
    }
    return
  }
  contacts.push({from, to, fromOnOther, toOnOther})
}

/** Whether `p` lies on the segment from `q` to `r` (`length` its squared length), given it lies on its line. */
function within(p: Point, q: Point, r: Point, length: number): boolean {
  const t = length ? dot(q, r, p) / length : 0
  return t >= -roundingEpsilon && t <= 1 + roundingEpsilon
}

/** The point at `position` along `list` (a sample's index plus a fraction of the next segment). */
function pointAt(list: readonly Point[], position: number): Point {
  const index = Math.min(Math.floor(position), list.length - 1),
    t = position - index
  const p = list[index] ?? {x: NaN, y: NaN},
    q = list[index + 1]
  return q && t > 0 ? {x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t} : p
}

/** The nearest sample of `list` before (`step` -1) or after (+1) `position` that is apart from `at`, if any. */
function neighbour(list: readonly Point[], position: number, step: -1 | 1, at: Point): Point | undefined {
  for (let index = step < 0 ? Math.ceil(position) - 1 : Math.floor(position) + 1; ; index += step) {
    const sample = list[index]
    if (!sample || Math.hypot(sample.x - at.x, sample.y - at.y) >= layoutEpsilon) return sample
  }
}

const turn = Math.PI * 2
/** The angle from direction `u` to direction `v`, counterclockwise, in [0, 2π). */
function angle(ux: number, uy: number, vx: number, vy: number): number {
  const value = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)
  return value < 0 ? value + turn : value
}

/** The samples of route `b` either side of `position` along it (the point `at`), unless it ends there. */
function around(b: readonly Point[], position: number, at: Point): {back: Point; on: Point} | undefined {
  const back = neighbour(b, position, -1, at),
    on = neighbour(b, position, 1, at)
  return back && on ? {back, on} : undefined
}

/**
 * Which side of a route passing through `at` (from `back` to `on`) the point `p` lies on, 1 or -1, as seen near `at`:
 * between its way on and its way back counterclockwise, or clockwise. 0 where `p` lies along it.
 */
function side({back, on}: {back: Point; on: Point}, at: Point, p: Point): number {
  const vx = on.x - at.x,
    vy = on.y - at.y
  const behind = angle(vx, vy, back.x - at.x, back.y - at.y),
    toward = angle(vx, vy, p.x - at.x, p.y - at.y)
  const e = layoutEpsilon
  if (toward < e || toward > turn - e || Math.abs(toward - behind) < e) return 0
  return toward < behind ? 1 : -1
}

const none: readonly Point[] = []

/** Where route `a` crosses route `b` across its `contacts` with it (see `contactCrossings`), or the first such place. */
export function contactCrossings(
  a: readonly Point[],
  b: readonly Point[],
  contacts: Contact[],
  skip: (point: Point) => boolean,
  first: boolean,
): readonly Point[] {
  if (!contacts.length) return none
  const result: Point[] = []
  for (const contact of mergedContacts(contacts)) {
    const met = contactCrossing(a, b, contact, skip)
    if (met) result.push(met)
    if (met && first) break
  }
  return result
}

/**
 * Where route `a` crosses route `b` across a contact (a point they share, or the whole stretch, see `Contact`): it
 * comes in from one side of `b` (its last sample before) and leaves to the other (its first sample after). Routes that
 * touch and turn back, run together and part to the side they came from, or begin or end there (a shared trunk) don't.
 * `skip` is asked about where the routes meet and the samples either side of that, on both routes: true for any
 * discards the crossing, whichever route is `a`.
 */
function contactCrossing(a: readonly Point[], b: readonly Point[], contact: Contact, skip: (point: Point) => boolean): Point | undefined {
  const start = pointAt(a, contact.from),
    end = pointAt(a, contact.to)
  const before = neighbour(a, contact.from, -1, start),
    after = neighbour(a, contact.to, 1, end)
  const into = around(b, contact.fromOnOther, start),
    out = around(b, contact.toOnOther, end)
  if (!before || !after || !into || !out) return undefined
  const entered = side(into, start, before)
  if (!entered || side(out, end, after) !== -entered) return undefined
  // `b`'s samples outside the stretch: at a single point both ways, else away from the stretch at either end.
  const forward = contact.toOnOther >= contact.fromOnOther
  const outside = contact.to > contact.from ? [forward ? into.back : into.on, forward ? out.on : out.back] : [into.back, into.on]
  if ([start, end, before, after, ...outside].some(skip)) return undefined
  return pointAt(a, (contact.from + contact.to) / 2)
}

/** Contacts joined into one per point or stretch the routes share, in order along the first route. */
function mergedContacts(contacts: Contact[]): Contact[] {
  // Few by now (`record` joins those in order), and each is the caller's own, so it is extended in place.
  contacts.sort((p, q) => p.from - q.from || p.to - q.to)
  const result: Contact[] = []
  for (const contact of contacts) {
    const current = result.at(-1)
    if (!current || contact.from > current.to + layoutEpsilon) result.push(contact)
    else if (contact.to > current.to) {
      current.to = contact.to
      current.toOnOther = contact.toOnOther
    }
  }
  return result
}
