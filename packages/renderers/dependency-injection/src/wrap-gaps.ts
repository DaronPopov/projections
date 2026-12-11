// The room a wrapped layer's arrows need: lanes down the gaps between its columns, and tracks in the gaps between rows.
import {corridorWidth, routeRadius, trackSpacing} from '@githubnext/projections-renderer-kit'
import {diMetrics} from './geometry.js'
import type {DiPosition} from './layout.js'
import {arrivalPorts, departurePorts, type PortedArrow} from './ports.js'
import {bundlesPerGap} from './constants.js'

/** An arrow the layout makes room for: its key, the units it joins and its change, which decide its ports. */
export interface DiArrow {
  key: string
  from: string
  to: string
  status: string
}

/**
 * An arrow down to a row below, as the router takes it (`routeLinks`): where it leaves its card and arrives on its
 * target, across, and the corridor between cards it runs down past the cards in its way, if any.
 */
export interface DiCourse {
  from: DiPosition
  to: DiPosition
  start: number
  end: number
  corridor: number | undefined
}

const half = diMetrics.width / 2
/** How far a corridor's runs keep from the cards on either side: the kit's corridor clearance. */
const clearance = corridorWidth(1) / 2

/** The cards in the rows an arrow passes, centred at `between`, and the corridors clear of them (see `corridorOf`). */
interface Passage {
  between: readonly number[]
  corridors: readonly number[]
}

/**
 * The cards centred at `between`, in the rows between an arrow's card and its target's, and the corridors the kit's
 * router (`routeBoxEdge`) can draft an arrow down past them: between them, and either side of them (a turn's radius
 * out), clear of every card.
 */
function passage(between: readonly number[]): Passage {
  const edges = [...new Set(between.flatMap(x => [x - half - clearance, x + half + clearance]))].toSorted((a, b) => a - b)
  const [first, last] = [edges[0], edges.at(-1)]
  const candidates =
    first === undefined || last === undefined
      ? []
      : [first - routeRadius, last + routeRadius, ...edges.slice(1).map((edge, index) => (edge + (edges[index] ?? edge)) / 2)]
  return {between, corridors: candidates.filter(x => !between.some(other => Math.abs(x - other) < half + clearance))}
}

/**
 * The corridor the router drafts an arrow from `start` to `end` down (`passage`): undefined when its one S, dropping
 * straight to `end`, comes within a unit of no card between. Of the corridors, the nearest the way, then the nearest
 * `start`.
 */
function corridorOf(start: number, end: number, {between, corridors}: Passage): number | undefined {
  if (!between.some(x => Math.abs(x - end) < half + 1)) return undefined
  const cost = (x: number) => Math.abs(x - start) + Math.abs(x - end)
  let best: number | undefined
  for (const x of corridors) {
    if (best === undefined || cost(x) < cost(best) || (cost(x) === cost(best) && Math.abs(x - start) < Math.abs(best - start))) best = x
  }
  return best
}

/**
 * Every arrow down to a row below, at `positions`, as the router takes it: leaving from the ports and arriving at the
 * ports `routeLinks` gives it (`departurePorts`, `arrivalPorts`), down the corridor it would take, if any (`corridorOf`).
 */
export function arrowCourses(positions: ReadonlyMap<string, DiPosition>, arrows: readonly DiArrow[]): DiCourse[] {
  const down = arrows.flatMap((arrow): (PortedArrow & {from: DiPosition; to: DiPosition})[] => {
    const from = positions.get(arrow.from),
      to = positions.get(arrow.to)
    return from && to && to.depth > from.depth ? [{key: arrow.key, fromId: arrow.from, toId: arrow.to, status: arrow.status, from, to}] : []
  })
  const width = () => diMetrics.width
  const departure = departurePorts(down, width)
  const startOf = (arrow: PortedArrow) => departure.get(arrow.key) ?? arrow.from.x
  const arrival = arrivalPorts(down, width, startOf)
  const rows: number[][] = []
  for (const position of positions.values()) (rows[position.depth] ??= []).push(position.x)
  const passages = new Map<string, Passage>()
  return down.map(arrow => {
    const span = `${arrow.from.depth}:${arrow.to.depth}`
    const known = passages.get(span) ?? passage(rows.slice(arrow.from.depth + 1, arrow.to.depth).flat())
    passages.set(span, known)
    const start = startOf(arrow),
      end = arrival.get(arrow.key) ?? arrow.to.x
    return {from: arrow.from, to: arrow.to, start, end, corridor: corridorOf(start, end, known)}
  })
}

/** `items` joined into groups wherever `joined` holds for two, directly or through others. */
function groupsOf<T>(items: readonly T[], joined: (a: T, b: T) => boolean): T[][] {
  const parent = items.map((_, index) => index)
  const root = (index: number): number => {
    const up = parent[index] ?? index
    return up === index ? index : (parent[index] = root(up))
  }
  items.forEach((a, i) => {
    items.slice(i + 1).forEach((b, offset) => {
      if (joined(a, b)) parent[root(i)] = root(i + 1 + offset)
    })
  })
  const groups = new Map<number, T[]>()
  items.forEach((item, index) => {
    groups.set(root(index), [...(groups.get(root(index)) ?? []), item])
  })
  return [...groups.values()]
}

/** Where an arrow leaves its card, as the router's bundles tell arrows apart: one port is one trunk. */
const portOf = (course: DiCourse) => `${course.from.depth}:${course.start.toFixed(1)}`

/**
 * The column gap the wrapped layer of the units `cells` needs: as wide as its busiest gap between columns needs (the
 * kit's `corridorWidth`) for the runs down it (`courses`) that overlap beside its rows, one lane for each port they
 * leave from, as the kit's `corridorLanes` spreads them. At least `diMetrics.columnGap`.
 */
export function wrappedGap(cells: readonly string[], positions: ReadonlyMap<string, DiPosition>, courses: readonly DiCourse[]): number {
  const placed = cells.flatMap(id => positions.get(id) ?? [])
  const depths = placed.map(position => position.depth),
    across = placed.map(position => position.x)
  const [top, bottom, left, right] = [Math.min(...depths), Math.max(...depths), Math.min(...across), Math.max(...across)]
  const runs = courses.flatMap(course =>
    course.corridor !== undefined &&
    course.corridor > left &&
    course.corridor < right &&
    course.from.depth < bottom &&
    course.to.depth > top
      ? [{course, x: course.corridor}]
      : [],
  )
  const groups = groupsOf(
    runs,
    (a, b) =>
      Math.abs(a.x - b.x) < trackSpacing &&
      Math.max(a.course.from.depth, b.course.from.depth) < Math.min(a.course.to.depth, b.course.to.depth),
  )
  return Math.max(diMetrics.columnGap, ...groups.map(group => corridorWidth(new Set(group.map(run => portOf(run.course))).size)))
}

/**
 * How much taller each gap between rows grows (by the row above it), so the gaps arrows from a wrapped layer turn in
 * hold every run that shares one on a track of its own (the kit's `routeTracks`): `trackSpacing` for each run past the
 * three a row gap holds (`diMetrics.rowGap`). An arrow turns once in the gap below its card, from its port to its
 * target's, or, down a corridor past cards (`courses`), into it in the gap below its card and out of it in the gap above
 * its target. Gaps where an arrow from a wrapped layer or down a corridor turns grow. Runs overlapping across are
 * counted together, and so are a port's runs one way, as the trunk they are.
 */
export function rowGapGrowth(positions: ReadonlyMap<string, DiPosition>, courses: readonly DiCourse[]): number[] {
  const turns: {gap: number; low: number; high: number; bundle: string; wrapped: boolean}[] = []
  const turn = (gap: number, a: number, b: number, bundle: string, wrapped: boolean) => {
    // The router's tracks spread only runs that cross.
    if (Math.abs(b - a) >= 2) turns.push({gap, low: Math.min(a, b), high: Math.max(a, b), bundle: `${bundle}:${Math.sign(b - a)}`, wrapped})
  }
  for (const course of courses) {
    const {corridor, from, to, start, end} = course
    if (corridor === undefined) turn(from.depth, start, end, portOf(course), from.wrapped)
    else {
      turn(from.depth, start, corridor, portOf(course), true)
      // Out of the corridor on its lane: one for each port, which the arrows it sends down that corridor share.
      turn(to.depth - 1, corridor, end, `${portOf(course)}:${corridor.toFixed(1)}`, true)
    }
  }
  const extra: number[] = []
  for (const gap of new Set(turns.filter(item => item.wrapped).map(item => item.gap))) {
    const groups = groupsOf(
      turns.filter(item => item.gap === gap),
      (p, q) => p.bundle === q.bundle || Math.min(p.high, q.high) - Math.max(p.low, q.low) > 2,
    )
    extra[gap] = Math.max(0, Math.max(...groups.map(group => new Set(group.map(item => item.bundle)).size)) - bundlesPerGap) * trackSpacing
  }
  return Array.from({length: Math.max(0, ...[...positions.values()].map(position => position.depth + 1))}, (_, gap) => extra[gap] ?? 0)
}
