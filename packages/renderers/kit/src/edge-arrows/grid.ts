// The cheapest orthogonal course around cards, on the grid their edges make, and round the boundaries' outlines.
import {arrowHeadReach} from '../arrowhead.js'
import type {ArrowBox, Point} from '../edge-arrows.js'
import {boundaryCornerClearance, boundaryGutter, type ArrowBoundary} from './boundaries.js'
import {clearance, crossesBox} from './boxes.js'

/** What crossing an outline costs a course, so it crosses one only to enter or leave its boundary. */
const crossingCost = 40
/** What passing through a boundary that holds neither end costs, on entering it: only when there is no other way. */
const foreignCost = 4000

/** The grid lines a boundary adds: a gutter either side of its outline, and round its heading. */
function boundaryLines(boundaries: readonly ArrowBoundary[], axis: 'x' | 'y'): number[] {
  const size = axis === 'x' ? 'width' : 'height'
  return boundaries.flatMap(boundary => [
    boundary[axis] - boundaryGutter,
    boundary[axis] + boundaryGutter,
    boundary[axis] + boundary[size] - boundaryGutter,
    boundary[axis] + boundary[size] + boundaryGutter,
    ...(boundary.heading
      ? [boundary.heading[axis] - boundaryGutter, boundary.heading[axis] + boundary.heading[size] + boundaryGutter]
      : []),
  ])
}

/** A straight run of a route: horizontal or vertical, at `at` across it, from `low` to `high` along it. */
export interface Run {
  horizontal: boolean
  at: number
  low: number
  high: number
}

/** Whether a straight leg runs beside one of `runs`, parallel and closer than `spacing`, for more than 2 units. */
function beside(a: Point, b: Point, runs: readonly Run[], spacing: number): boolean {
  if (!runs.length) return false
  const horizontal = a.y === b.y
  const at = horizontal ? a.y : a.x
  const [low, high] = horizontal ? [Math.min(a.x, b.x), Math.max(a.x, b.x)] : [Math.min(a.y, b.y), Math.max(a.y, b.y)]
  return runs.some(
    run => run.horizontal === horizontal && Math.abs(run.at - at) < spacing - 0.01 && Math.min(high, run.high) - Math.max(low, run.low) > 2,
  )
}

/**
 * What a straight leg from `a` to `b` (horizontal or vertical) costs past the boundaries, or Infinity where it may not
 * go: through a heading, along an outline within the gutter, or across one near a corner. Crossing an outline costs
 * `crossingCost`, and entering a boundary that holds neither end (not in `own`) `foreignCost`.
 */
export function boundaryLegCost(a: Point, b: Point, boundaries: readonly ArrowBoundary[], own: ReadonlySet<ArrowBoundary>): number {
  const horizontal = a.y === b.y
  const [low, high] = horizontal ? [Math.min(a.x, b.x), Math.max(a.x, b.x)] : [Math.min(a.y, b.y), Math.max(a.y, b.y)]
  const at = horizontal ? a.y : a.x
  let cost = 0
  for (const boundary of boundaries) {
    const heading = boundary.heading
    if (heading) {
      const [h0, h1, a0, a1] = horizontal
        ? [heading.x, heading.x + heading.width, heading.y, heading.y + heading.height]
        : [heading.y, heading.y + heading.height, heading.x, heading.x + heading.width]
      if (at > a0 - boundaryGutter && at < a1 + boundaryGutter && high > h0 - boundaryGutter && low < h1 + boundaryGutter) return Infinity
    }
    const [s0, s1, c0, c1] = horizontal
      ? [boundary.x, boundary.x + boundary.width, boundary.y, boundary.y + boundary.height]
      : [boundary.y, boundary.y + boundary.height, boundary.x, boundary.x + boundary.width]
    // Along a side parallel to the leg.
    for (const side of [c0, c1]) {
      if (Math.abs(at - side) < boundaryGutter && high > s0 && low < s1) return Infinity
    }
    // Across the sides square to it.
    if (at <= c0 || at >= c1) continue
    for (const side of [s0, s1]) {
      if (side <= low || side >= high) continue
      if (Math.min(at - c0, c1 - at) < boundaryCornerClearance) return Infinity
      cost += crossingCost
      const entering = horizontal ? (b.x - a.x) * (side === s0 ? 1 : -1) > 0 : (b.y - a.y) * (side === s0 ? 1 : -1) > 0
      if (entering && !own.has(boundary)) cost += foreignCost
    }
  }
  return cost
}

/**
 * The cheapest orthogonal course from `start` to `end`, leaving and arriving along the given directions, round
 * `boxes` and keeping to `boundaries` (see `boundaryLegCost`; `own` are those holding its ends). Undefined when none.
 */
export function routeAroundCards(
  start: Point,
  end: Point,
  startDirection: Point,
  endDirection: Point,
  boxes: ArrowBox[],
  boundaries: readonly ArrowBoundary[] = [],
  own: ReadonlySet<ArrowBoundary> = new Set(),
  /** Other routes' straight runs, which no leg runs beside closer than `laneSpacing`, though it may cross them. */
  runs: readonly Run[] = [],
  laneSpacing = 10,
  /** Most steps the search takes before it gives up, so a crowded grid with no course costs little. */
  budget = Infinity,
): Point[] | undefined {
  const departure = {x: start.x + startDirection.x * 14, y: start.y + startDirection.y * 14}
  // Far enough out that the last corner's curve ends before the arrowhead's straight lead-in begins.
  const arrival = {x: end.x + endDirection.x * arrowHeadReach * 2, y: end.y + endDirection.y * arrowHeadReach * 2}
  const xs = [
    ...new Set([
      departure.x,
      arrival.x,
      ...boxes.flatMap(box => [box.x - clearance, box.x + box.width + clearance]),
      ...boundaryLines(boundaries, 'x'),
      ...runs.filter(run => !run.horizontal).flatMap(run => [run.at - laneSpacing, run.at + laneSpacing]),
    ]),
  ].toSorted((a, b) => a - b)
  const ys = [
    ...new Set([
      departure.y,
      arrival.y,
      ...boxes.flatMap(box => [box.y - clearance, box.y + box.height + clearance]),
      ...boundaryLines(boundaries, 'y'),
      ...runs.filter(run => run.horizontal).flatMap(run => [run.at - laneSpacing, run.at + laneSpacing]),
    ]),
  ].toSorted((a, b) => a - b)
  const point = (x: number, y: number): Point => ({x: xs[x]!, y: ys[y]!})
  const startX = xs.indexOf(departure.x),
    startY = ys.indexOf(departure.y)
  const endX = xs.indexOf(arrival.x),
    endY = ys.indexOf(arrival.y)
  const initialDirection = startDirection.x ? (startDirection.x > 0 ? 0 : 2) : startDirection.y > 0 ? 1 : 3
  const finalDirection = endDirection.x ? (endDirection.x > 0 ? 2 : 0) : endDirection.y > 0 ? 3 : 1
  const directions = [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
  ] as const
  const key = (x: number, y: number, direction: number) => (x * ys.length + y) * 4 + direction
  const previous = new Map<number, number>()
  const costs = new Map([[key(startX, startY, initialDirection), 0]])
  // Among boundaries the search is A*, by the distance left (every leg costs at least its length), since a boundary's
  // costs would otherwise send it over most of the grid; round cards alone it is the plain search it always was.
  const goal = point(endX, endY)
  const estimate = boundaries.length ? (x: number, y: number) => Math.abs(xs[x]! - goal.x) + Math.abs(ys[y]! - goal.y) : () => 0
  // Each leg's cost, found once: a leg is tried from either end, in each direction it may be entered.
  const legs = new Map<number, number>()
  const legCost = (x: number, y: number, nx: number, ny: number): number => {
    const id = (Math.min(x, nx) * ys.length + Math.min(y, ny)) * 2 + (x === nx ? 1 : 0)
    let found = legs.get(id)
    if (found === undefined) {
      const from = point(x, y),
        to = point(nx, ny)
      found =
        boxes.some(box => crossesBox(from, to, box)) || beside(from, to, runs, laneSpacing)
        ? Infinity
        : (boundaries.length ? boundaryLegCost(from, to, boundaries, own) : 0) + Math.abs(to.x - from.x) + Math.abs(to.y - from.y)
      legs.set(id, found)
    }
    return found
  }
  const frontier = new Frontier()
  frontier.push({x: startX, y: startY, direction: initialDirection, cost: 0, rank: estimate(startX, startY)})
  let finished: number | undefined
  for (let steps = 0; frontier.size && steps < budget; steps++) {
    const current = frontier.pop()!
    const currentKey = key(current.x, current.y, current.direction)
    if (current.cost !== costs.get(currentKey)) continue
    if (current.x === endX && current.y === endY && current.direction === finalDirection) {
      finished = currentKey
      break
    }
    for (let direction = 0; direction < directions.length; direction++) {
      const [dx, dy] = directions[direction]!
      const x = current.x + dx,
        y = current.y + dy
      if (x < 0 || x >= xs.length || y < 0 || y >= ys.length) continue
      const leg = legCost(current.x, current.y, x, y)
      if (leg === Infinity) continue
      const nextKey = key(x, y, direction)
      const cost = current.cost + leg + (direction === current.direction ? 0 : 28)
      if (cost >= (costs.get(nextKey) ?? Infinity)) continue
      costs.set(nextKey, cost)
      previous.set(nextKey, currentKey)
      frontier.push({x, y, direction, cost, rank: cost + estimate(x, y)})
    }
  }
  if (finished === undefined) return undefined
  const route: Point[] = []
  for (let current: number | undefined = finished; current !== undefined; current = previous.get(current)) {
    const cell = Math.floor(current / 4)
    route.push(point(Math.floor(cell / ys.length), cell % ys.length))
  }
  route.reverse()
  return [start, ...route, end]
}

interface Step {
  x: number
  y: number
  direction: number
  cost: number
  /** Its cost and an estimate of the cost left: the order the search takes steps in. */
  rank: number
}

/**
 * The steps still to take, lowest rank first, and of those as low the latest added: a binary heap, so a grid of many
 * cards and boundaries is searched quickly.
 */
class Frontier {
  private readonly heap: {step: Step; order: number}[] = []
  private added = 0

  get size(): number {
    return this.heap.length
  }

  push(step: Step): void {
    const heap = this.heap
    heap.push({step, order: this.added++})
    for (let index = heap.length - 1; index > 0;) {
      const parent = (index - 1) >> 1
      if (!this.before(index, parent)) break
      ;[heap[index], heap[parent]] = [heap[parent]!, heap[index]!]
      index = parent
    }
  }

  pop(): Step | undefined {
    const heap = this.heap
    const top = heap[0]
    const last = heap.pop()
    if (!top || !last || !heap.length) return top?.step
    heap[0] = last
    for (let index = 0; ;) {
      const left = 2 * index + 1,
        right = left + 1
      let next = index
      if (left < heap.length && this.before(left, next)) next = left
      if (right < heap.length && this.before(right, next)) next = right
      if (next === index) break
      ;[heap[index], heap[next]] = [heap[next]!, heap[index]!]
      index = next
    }
    return top.step
  }

  private before(a: number, b: number): boolean {
    const p = this.heap[a]!,
      q = this.heap[b]!
    return p.step.rank < q.step.rank || (p.step.rank === q.step.rank && p.order > q.order)
  }
}
