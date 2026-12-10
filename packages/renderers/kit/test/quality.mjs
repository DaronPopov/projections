// Geometric quality measures for relationship routes (chains of cubic Béziers).
import {routeRadius, sampleSpline} from '../dist/index.js'

function derivatives(p0, p1, p2, p3, t) {
  const s = 1 - t
  return [
    {
      x: 3 * (s * s * (p1.x - p0.x) + 2 * s * t * (p2.x - p1.x) + t * t * (p3.x - p2.x)),
      y: 3 * (s * s * (p1.y - p0.y) + 2 * s * t * (p2.y - p1.y) + t * t * (p3.y - p2.y)),
    },
    {
      x: 6 * (s * (p2.x - 2 * p1.x + p0.x) + t * (p3.x - 2 * p2.x + p1.x)),
      y: 6 * (s * (p2.y - 2 * p1.y + p0.y) + t * (p3.y - 2 * p2.y + p1.y)),
    },
  ]
}

/** Signed curvature samples along the route, skipping degenerate points. */
export function curvatures(route, steps = 24) {
  const values = []
  for (let i = 0; i + 3 < route.length; i += 3) {
    const [p0, p1, p2, p3] = route.slice(i, i + 4)
    for (let k = 0; k <= steps; k++) {
      const [d1, d2] = derivatives(p0, p1, p2, p3, k / steps)
      const speed = Math.hypot(d1.x, d1.y)
      if (speed < 1e-3) continue
      values.push((d1.x * d2.y - d1.y * d2.x) / speed ** 3)
    }
  }
  return values
}

/** How many times the route visibly changes the way it turns (see the kit's `inflections`). */
export {inflections} from '../dist/index.js'

/** Tightest turn radius along the route. */
export function minimumRadius(route) {
  return Math.min(Infinity, ...curvatures(route).map(curvature => 1 / Math.abs(curvature)))
}

/** Largest change of direction at a join between segments, in degrees. */
export function largestKink(route) {
  let worst = 0
  const unit = (a, b) => {
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    return length < 1e-6 ? undefined : {x: (b.x - a.x) / length, y: (b.y - a.y) / length}
  }
  for (let i = 3; i + 1 < route.length; i += 3) {
    const before = unit(route[i - 1], route[i]) ?? unit(route[i - 2], route[i]) ?? unit(route[i - 3], route[i])
    const after = unit(route[i], route[i + 1]) ?? unit(route[i], route[i + 2]) ?? unit(route[i], route[i + 3])
    if (!before || !after) continue
    worst = Math.max(worst, (Math.acos(Math.max(-1, Math.min(1, before.x * after.x + before.y * after.y))) * 180) / Math.PI)
  }
  return worst
}

/** The largest turn a route makes one way without turning back, in degrees (see the kit's `largestTurn`). */
export {largestTurn} from '../dist/index.js'

/** Each straight segment of the route (control points on its chord) longer than half a unit, as its direction and length. */
export function straightSegments(route) {
  const result = []
  for (let i = 0; i + 3 < route.length; i += 3) {
    const [p0, p1, p2, p3] = route.slice(i, i + 4)
    const length = Math.hypot(p3.x - p0.x, p3.y - p0.y)
    if (length < 0.5) continue
    const off = point => Math.abs((point.x - p0.x) * (p3.y - p0.y) - (point.y - p0.y) * (p3.x - p0.x)) / length
    if (off(p1) > 0.01 || off(p2) > 0.01) continue
    result.push({from: p0, to: p3, length, direction: {x: (p3.x - p0.x) / length, y: (p3.y - p0.y) / length}})
  }
  return result
}

/**
 * Straight segments that are neither horizontal nor vertical (within 0.5°), and
 * visibly so: one that strays less than a tenth of a pixel off the axis (a
 * sliver of an S across a sub-pixel offset) draws as a straight line. A brief
 * S's slant (`briefStretches`) is the one diagonal the kit draws, so it isn't
 * one of these.
 */
export function diagonalStraights(route) {
  const tolerance = Math.sin((0.5 * Math.PI) / 180)
  const parts = stretches(route)
  const at = point => `${point.x},${point.y}`
  const slants = new Set(
    [...briefStretches(parts, routeRadius)].flatMap(index => (parts[index].kind === 'straight' ? [at(parts[index].from)] : [])),
  )
  return straightSegments(route).filter(
    ({from, direction, length}) =>
      !slants.has(at(from)) &&
      Math.abs(direction.x) > tolerance &&
      Math.abs(direction.y) > tolerance &&
      length * Math.min(Math.abs(direction.x), Math.abs(direction.y)) >= 0.1,
  )
}

/**
 * The largest angle, in degrees, between the route's direction and `axis` (the
 * way it travels from source to target): at most 90 for a route that never
 * doubles back; a hairpin or cusp reaches 180.
 */
export function largestDeviation(route, axis) {
  let worst = 0
  for (let i = 0; i + 3 < route.length; i += 3) {
    const [p0, p1, p2, p3] = route.slice(i, i + 4)
    for (let k = 0; k <= 24; k++) {
      const [d] = derivatives(p0, p1, p2, p3, k / 24)
      const speed = Math.hypot(d.x, d.y)
      if (speed < 1e-3) continue
      const cos = (d.x * axis.x + d.y * axis.y) / speed
      worst = Math.max(worst, (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI)
    }
  }
  return worst
}

/**
 * Each stretch of a route as drafted: `straight` (with whether it is
 * axis-aligned) or `arc` (with its radius and turn in degrees, from its end
 * tangents and chord).
 */
export function stretches(route) {
  const result = []
  for (let i = 0; i + 3 < route.length; i += 3) {
    const [p0, p1, p2, p3] = route.slice(i, i + 4)
    const chord = Math.hypot(p3.x - p0.x, p3.y - p0.y)
    if (chord < 1e-6) continue
    const off = point => Math.abs((point.x - p0.x) * (p3.y - p0.y) - (point.y - p0.y) * (p3.x - p0.x)) / chord
    if (off(p1) < 0.01 && off(p2) < 0.01) {
      result.push({kind: 'straight', from: p0, to: p3, aligned: Math.abs(p3.x - p0.x) < 0.01 || Math.abs(p3.y - p0.y) < 0.01})
      continue
    }
    const d0 = {x: p1.x - p0.x, y: p1.y - p0.y},
      d1 = {x: p3.x - p2.x, y: p3.y - p2.y}
    const turn = Math.acos(Math.max(-1, Math.min(1, (d0.x * d1.x + d0.y * d1.y) / (Math.hypot(d0.x, d0.y) * Math.hypot(d1.x, d1.y)))))
    const unit = d => ({x: d.x / Math.hypot(d.x, d.y), y: d.y / Math.hypot(d.x, d.y)})
    result.push({
      kind: 'arc',
      from: p0,
      to: p3,
      radius: chord / (2 * Math.sin(turn / 2)),
      degrees: (turn * 180) / Math.PI,
      leaving: unit(d0),
      arriving: unit(d1),
      handles: [Math.hypot(d0.x, d0.y), Math.hypot(d1.x, d1.y)],
    })
  }
  return result
}

/** Whether a direction runs across or along the page. */
const square = d => Math.min(Math.abs(d.x), Math.abs(d.y)) < 0.01

/** Whether an arc is a circular arc of its radius: its handles reach their share of it for its angle. */
const circular = arc =>
  arc.handles.every(handle => Math.abs(handle - (4 / 3) * Math.tan((arc.degrees * Math.PI) / 720) * arc.radius) < 0.05)

/**
 * The indices of the stretches that make up brief S's (the kit's `briefSpline`): a jog of less than two full turns
 * drawn as a bend leaving square to the page, a short straight slant, and a bend of the same radius and angle back to
 * the same direction, no more than two full turns of `radius` long along the route and at most `slant` of slant.
 */
export function briefStretches(parts, radius, slant = radius / 2) {
  const brief = new Set()
  for (let index = 0; index < parts.length; index++) {
    const first = parts[index]
    if (first?.kind !== 'arc' || first.degrees >= 89.5 || !square(first.leaving) || !circular(first)) continue
    const middle = parts[index + 1]
    const hasSlant = middle?.kind === 'straight' && !middle.aligned
    const second = parts[index + (hasSlant ? 2 : 1)]
    if (second?.kind !== 'arc' || !circular(second)) continue
    const slantLength = hasSlant ? Math.hypot(middle.to.x - middle.from.x, middle.to.y - middle.from.y) : 0
    const back = first.leaving.x * second.arriving.x + first.leaving.y * second.arriving.y
    const along = Math.abs((second.to.x - first.from.x) * first.leaving.x + (second.to.y - first.from.y) * first.leaving.y)
    const across = Math.abs((second.to.x - first.from.x) * first.leaving.y - (second.to.y - first.from.y) * first.leaving.x)
    const matched = Math.abs(second.degrees - first.degrees) < 0.5 && Math.abs(second.radius - first.radius) < 0.5
    const bounded = first.radius <= radius + 0.5 && slantLength <= slant && along <= 2 * radius + 0.5 && across < 2 * radius
    if (!matched || back < 0.9999 || !bounded) continue
    for (let at = index; at <= index + (hasSlant ? 2 : 1); at++) brief.add(at)
  }
  return brief
}

/**
 * How a route breaks the drafting rules: a straight stretch that isn't
 * axis-aligned, an arc that isn't a quarter circle, or one smaller than
 * `radius` that doesn't use up a leg beside it (see `turnRadii`): it must meet
 * another turn directly, the route's start, or the final straight run of at
 * most `lead` into the arrowhead. The one exception to square runs and quarter
 * turns is a brief S (`briefStretches`).
 */
export function draftingIssues(route, radius, lead = 17.5) {
  const issues = []
  const parts = stretches(route)
  const brief = briefStretches(parts, radius)
  const length = part => Math.hypot(part.to.x - part.from.x, part.to.y - part.from.y)
  for (const [index, part] of parts.entries()) {
    if (brief.has(index)) continue
    if (part.kind === 'straight') {
      if (!part.aligned) issues.push('diagonal straight')
      continue
    }
    if (Math.abs(part.degrees - 90) > 0.5) issues.push(`${part.degrees.toFixed(1)}° arc, not a quarter turn`)
    if (part.radius > radius + 0.5) issues.push(`arc radius ${part.radius.toFixed(1)}`)
    if (part.radius >= radius - 0.5) continue
    const before = parts[index - 1],
      after = parts[index + 1]
    const meetsTurn = before?.kind === 'arc' || after?.kind === 'arc'
    const meetsStart = index === 0
    const meetsLead = index === parts.length - 2 && after.kind === 'straight' && length(after) <= lead
    if (!meetsTurn && !meetsStart && !meetsLead && index !== parts.length - 1) issues.push(`arc radius ${part.radius.toFixed(1)}`)
  }
  return issues
}

/**
 * Parallel runs of different routes closer than `spacing`: straight stretches
 * of one orientation overlapping by more than 2 units, except where routes
 * leaving one port run together (a trunk, within 0.75 units).
 */
export function crowdedRuns(routes, spacing) {
  const issues = []
  for (let i = 0; i < routes.length; i++) {
    for (let j = i + 1; j < routes.length; j++) {
      const a = routes[i],
        b = routes[j]
      const trunk = Math.hypot(a.points[0].x - b.points[0].x, a.points[0].y - b.points[0].y) < 0.5
      for (const s of stretches(a.points).filter(part => part.kind === 'straight' && part.aligned)) {
        for (const t of stretches(b.points).filter(part => part.kind === 'straight' && part.aligned)) {
          const horizontal = part => Math.abs(part.to.y - part.from.y) < 0.01
          if (horizontal(s) !== horizontal(t)) continue
          const [along, across] = horizontal(s) ? ['x', 'y'] : ['y', 'x']
          const overlap =
            Math.min(Math.max(s.from[along], s.to[along]), Math.max(t.from[along], t.to[along])) -
            Math.max(Math.min(s.from[along], s.to[along]), Math.min(t.from[along], t.to[along]))
          const distance = Math.abs(s.from[across] - t.from[across])
          // Routes from one port within a fraction of a unit of each other are one trunk, drawn as one line.
          if (overlap <= 2 || (trunk && distance < 0.75)) continue
          if (distance < spacing - 0.01) issues.push(`${a.key} and ${b.key}: runs ${distance.toFixed(1)} apart`)
        }
      }
    }
  }
  return issues
}

/**
 * How the ports where routes meet one side of a card break the attachment
 * rules: `ports` are the routes' positions along that side (in the order of
 * where they come from) and `middle`, `length` the side's centre and length.
 * Ports are spread evenly (within 0.5) over a band centred on the side, at
 * most `spacing` apart and at least `inset` from its ends, in their order; a
 * lone port meets the centre.
 */
export function portIssues(ports, middle, length, spacing, inset) {
  const issues = []
  if (!ports.length) return issues
  const sorted = [...ports].toSorted((a, b) => a - b)
  if (ports.some((port, index) => port !== sorted[index])) issues.push('not in the order the routes come from')
  const mean = sorted.reduce((sum, port) => sum + port, 0) / sorted.length
  if (Math.abs(mean - middle) > 0.5) issues.push(`band off centre by ${(mean - middle).toFixed(1)}`)
  if (sorted.length > 1) {
    const steps = sorted.slice(1).map((port, index) => port - sorted[index])
    if (Math.max(...steps) - Math.min(...steps) > 0.5) issues.push(`uneven spacing ${steps.map(step => step.toFixed(1)).join(', ')}`)
    if (steps[0] > spacing + 0.5) issues.push(`spacing ${steps[0].toFixed(1)} over ${spacing}`)
    if (sorted[0] - (middle - length / 2) < inset - 0.5 || middle + length / 2 - sorted.at(-1) < inset - 0.5) {
      issues.push('port too near a corner')
    }
  }
  return issues
}

/**
 * How far, in layout units, route `b` runs along route `a` without a break: its longest stretch of samples (a unit apart)
 * within `touching` of one of `a`'s. A crossing or a meeting is a few units; a shared course is longer.
 */
export function sharedCourse(a, b, touching = 2) {
  // A cubic chain lies within its control points' box: routes whose boxes are apart share nothing.
  const box = route => ({
    left: Math.min(...route.map(point => point.x)),
    right: Math.max(...route.map(point => point.x)),
    top: Math.min(...route.map(point => point.y)),
    bottom: Math.max(...route.map(point => point.y)),
  })
  const [p, q] = [box(a), box(b)]
  if (p.left > q.right + touching || q.left > p.right + touching || p.top > q.bottom + touching || q.top > p.bottom + touching) return 0
  const cell = (x, y) => `${Math.floor(x / touching)},${Math.floor(y / touching)}`
  const cells = new Map()
  for (const point of sampleSpline(a, 1)) {
    const key = cell(point.x, point.y)
    cells.set(key, [...(cells.get(key) ?? []), point])
  }
  const near = point => {
    const [column, row] = [Math.floor(point.x / touching), Math.floor(point.y / touching)]
    for (let x = column - 1; x <= column + 1; x++) {
      for (let y = row - 1; y <= row + 1; y++) {
        if (cells.get(`${x},${y}`)?.some(other => Math.hypot(other.x - point.x, other.y - point.y) < touching)) return true
      }
    }
    return false
  }
  let run = 0,
    longest = 0
  for (const point of sampleSpline(b, 1)) {
    run = near(point) ? run + 1 : 0
    longest = Math.max(longest, run)
  }
  return longest
}
