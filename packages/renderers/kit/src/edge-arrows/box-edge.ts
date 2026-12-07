// An arrow from one card to another, around the cards in its way.
import {getBoxToBoxArrow} from 'perfect-arrows'
import {arrowHeadLength as edgeArrowHeadLength} from '../arrowhead.js'
import {cardBorderOutset} from '../border.js'
import type {ArrowBox, Point} from '../edge-arrows.js'
import {sBend} from '../routes/s-bend.js'
import {lineSpline, sampleSpline, splinePath} from '../splines.js'
import {holding, respectsBoundaries, type ArrowBoundary} from './boundaries.js'
import {contains, outward} from './boxes.js'
import {boxEdgeTurn, corridorRoute, fitTrack, type CorridorRun, type EdgeTurn} from './corridor.js'
import {aroundCards, leastOverlap, overlapSpacing} from './around.js'
import {finishArrow} from './paths.js'

/**
 * An arrow from one card to another, around `obstacles`, ending at the base
 * of the kit's arrowhead (draw it with `EdgeArrowMarker`). Facing sides are
 * joined by the kit's one clean S (see `sBend`); a downward S blocked by a
 * card is drafted down the nearest clear corridor between cards instead, and
 * failing that the arrow is routed around the cards on a grid. The head's
 * painted tip stops `outset` outside the target's box, on the outer edge of
 * its border (see `cardBorderOutset`, the default for kit cards).
 *
 * With `boundaries` (pass `BoxEdgeOptions` in place of `style`), the arrow keeps to the boundaries round cards: it
 * crosses an outline only to leave its source's boundaries or enter its target's, square to it and away from its
 * corners, never runs along one within `boundaryGutter`, never crosses a heading and passes through no other
 * boundary, going round them through the gaps between them; where no such route exists, it is routed as without them.
 *
 * @param from - The source card's box.
 * @param target - The target card's box.
 * @param obstacles - Other cards the arrow must not cross.
 * @param style - `curved` (the default) for flowing routes, `orthogonal` for straight runs with rounded corners; or
 *   every option at once (`BoxEdgeOptions`), the only way to pass `boundaries`.
 * @param ports - Where on the source and target boxes the arrow leaves and arrives, instead of the nearest sides.
 * @param outset - How far outside the target's box the head's tip stops.
 * @param tracks - Where a downward arrow's S runs sit off their bands' middles (see `routeBoxEdge`).
 * @param lane - Where a drafted arrow's run down a corridor sits off its middle (see `routeBoxEdge`).
 * @returns The path `d` (from `start` to the head's `base`), the endpoints with `end` at the head's tip, the
 *   S turns a downward route takes, for `routeTracks`, and its run down a corridor, for `corridorLanes`.
 * @throws `NoRouteError` when no route around the cards can be found (see `routeBoxEdge`, which returns that case),
 *   and `RangeError` for boxes that can't be joined at all, such as ones with non-finite coordinates.
 */
export function boxEdge(
  from: ArrowBox,
  target: ArrowBox,
  obstacles: ArrowBox[] = [],
  style: 'curved' | 'orthogonal' | BoxEdgeOptions = 'curved',
  ports: {start?: Point; end?: Point} = {},
  outset = cardBorderOutset(),
  tracks: readonly number[] = [],
  lane = 0,
): BoxEdge {
  const routed = routeBoxEdge(from, target, obstacles, style, ports, outset, tracks, lane)
  if ('blocked' in routed) throw new NoRouteError(routed)
  return routed
}

/** Every option of `boxEdge` and `routeBoxEdge`, as one object in place of `style`; each has the same default. */
export interface BoxEdgeOptions {
  /** `curved` (the default) for flowing routes, `orthogonal` for straight runs with rounded corners. */
  style?: 'curved' | 'orthogonal' | undefined
  /** Where on the source and target boxes the arrow leaves and arrives, instead of the nearest sides. */
  ports?: {start?: Point; end?: Point} | undefined
  /** How far outside the target's box the head's tip stops; `cardBorderOutset()` by default. */
  outset?: number | undefined
  /** Where a downward arrow's S runs sit off their bands' middles (see `routeBoxEdge`). */
  tracks?: readonly number[] | undefined
  /** Where a drafted arrow's run down a corridor sits off its middle (see `routeBoxEdge`). */
  lane?: number | undefined
  /**
   * The boundaries round cards the arrow keeps to (see `ArrowBoundary` and `boundaryAround`): drawn outlines it crosses
   * only to leave its source's or enter its target's, and headings it never crosses.
   */
  boundaries?: readonly ArrowBoundary[] | undefined
}

/** A `boxEdge` arrow: its path `d`, endpoints, and the S turns a downward route takes. */
export interface BoxEdge {
  /** The SVG path, from `start` to the head's `base`. */
  d: string
  /** Where the arrow leaves its source card. */
  start: Point
  /** The base of the arrowhead, where the path ends. */
  base: Point
  /** The head's tip, `outset` outside the target card. */
  end: Point
  /** The S turns a downward route takes, for `routeTracks`. */
  turns?: EdgeTurn[]
  /** A drafted route's run down a corridor between cards, for `corridorLanes`. */
  corridor?: CorridorRun
}

/**
 * No route around the cards exists (`routeBoxEdge`): `least` is the candidate that overlaps the obstacles least
 * (fewest cards crossed, then the shortest stretch inside them), and `crossed` the indices in `obstacles` it crosses.
 * Whether to draw it is the caller's policy, and drawing it should be reported.
 */
export interface BlockedBoxEdge {
  /** No route clears the cards. */
  blocked: true
  /** The candidate route that overlaps the obstacles least. */
  least: BoxEdge
  /** The indices in `obstacles` of the cards `least` crosses. */
  crossed: number[]
}

/** `boxEdge` found no route around the cards; `blocked` says which least-overlapping route there is. */
export class NoRouteError extends Error {
  /** `NoRouteError`. */
  override name = 'NoRouteError'
  /** The least-overlapping route, and the cards it crosses. */
  readonly blocked: BlockedBoxEdge

  constructor(blocked: BlockedBoxEdge) {
    super('Cannot route an arrow around the cards.')
    this.blocked = blocked
  }
}

/**
 * `boxEdge`, with no route around the cards as a result rather than an error: a `BlockedBoxEdge` with the
 * least-overlapping route, for the caller to draw and report or to refuse. Boxes that can't be joined at all still
 * throw a `RangeError`.
 */
export function routeBoxEdge(
  from: ArrowBox,
  target: ArrowBox,
  obstacles: ArrowBox[] = [],
  style: 'curved' | 'orthogonal' | BoxEdgeOptions = 'curved',
  ports: {start?: Point; end?: Point} = {},
  outset = cardBorderOutset(),
  /**
   * Where a downward arrow's runs sit off their bands' middles, when they share a gap (see `RouteOptions.track`):
   * one per S it turns on (`turns` of the result), in order from its source.
   */
  tracks: readonly number[] = [],
  /**
   * Where a drafted arrow's run down a corridor between cards sits off the corridor's middle, when runs share it (see
   * `corridorLanes`); kept inside the corridor.
   */
  lane = 0,
): BoxEdge | BlockedBoxEdge {
  if (typeof style === 'object') {
    const options = style
    return routeWithin(
      from,
      target,
      obstacles,
      options.style ?? 'curved',
      options.ports ?? {},
      options.outset ?? cardBorderOutset(),
      options.tracks ?? [],
      options.lane ?? 0,
      options.boundaries ?? [],
    )
  }
  return routeWithin(from, target, obstacles, style, ports, outset, tracks, lane, [])
}

/** `routeBoxEdge` with its options apart, and the boundaries it keeps to. */
function routeWithin(
  from: ArrowBox,
  target: ArrowBox,
  obstacles: ArrowBox[],
  style: 'curved' | 'orthogonal',
  ports: {start?: Point; end?: Point},
  outset: number,
  tracks: readonly number[],
  lane: number,
  boundaries: readonly ArrowBoundary[],
): BoxEdge | BlockedBoxEdge {
  for (const box of [from, target, ...obstacles, ...boundaries]) {
    if (![box.x, box.y, box.width, box.height].every(Number.isFinite) || box.width < 0 || box.height < 0) {
      throw new RangeError(`Cannot route an arrow with the card box ${JSON.stringify(box)}: boxes need finite coordinates and sizes.`)
    }
  }
  const to = {x: target.x - outset, y: target.y - outset, width: target.width + 2 * outset, height: target.height + 2 * outset}
  let endPort = ports.end
  if (endPort) {
    const [nx, ny] = outward(target, endPort.x, endPort.y)
    endPort = {x: endPort.x + nx * outset, y: endPort.y + ny * outset}
  }
  const [sx, sy, , , ex, ey] = getBoxToBoxArrow(from.x, from.y, from.width, from.height, to.x, to.y, to.width, to.height, {
    bow: 0,
    padStart: 0,
    padEnd: 0,
  })
  if (sx === undefined || sy === undefined || ex === undefined || ey === undefined || ![sx, sy, ex, ey].every(Number.isFinite)) {
    throw new RangeError('Cannot join these cards with an arrow: their boxes have no finite edge points.')
  }
  const [sourceX, sourceY] = outward(from, sx, sy)
  const [targetX, targetY] = outward(to, ex, ey)
  const downward = to.y - (from.y + from.height) > 40 && (sourceX !== 0 || targetX !== 0)
  const centerFrom = from.x + from.width / 2,
    centerTo = to.x + to.width / 2
  const spread = (centerTo - centerFrom) * 0.22
  const start =
    ports.start ??
    (downward
      ? {x: Math.max(from.x + 20, Math.min(from.x + from.width - 20, centerFrom + spread)), y: from.y + from.height}
      : {x: sx, y: sy})
  const end = endPort ?? (downward ? {x: Math.max(to.x + 20, Math.min(to.x + to.width - 20, centerTo - spread)), y: to.y} : {x: ex, y: ey})
  const [fromX, fromY] = ports.start ? outward(from, start.x, start.y) : downward ? [0, 1] : [sourceX, sourceY]
  const [toX, toY] = endPort ? outward(to, end.x, end.y) : downward ? [0, -1] : [targetX, targetY]
  const handle = Math.min(64, Math.max(18, Math.hypot(end.x - start.x, end.y - start.y) * 0.35))
  const control1 = {x: start.x + fromX * handle, y: start.y + fromY * handle}
  const control2 = {x: end.x + toX * handle, y: end.y + toY * handle}
  // Leaving a card's side for the facing side of another card ahead: the kit's one clean S, like every graph route.
  const facing = fromX === -toX && fromY === -toY ? {x: fromX, y: fromY} : undefined
  const cards = [from, to, ...obstacles]
  const turn = facing?.y === 1 ? boxEdgeTurn(start, end, cards, outset) : undefined
  const s = facing ? sBend(start, end, facing, turn ? {band: turn.band, track: fitTrack(turn.band, tracks[0] ?? 0)} : {}) : undefined
  const direct = s
    ? {
        d: splinePath(
          s
            .slice(0, -3)
            .concat(
              lineSpline(s.at(-4)!, {x: end.x - facing!.x * edgeArrowHeadLength, y: end.y - facing!.y * edgeArrowHeadLength}).slice(1),
            ),
        ),
        start,
        base: {x: end.x - facing!.x * edgeArrowHeadLength, y: end.y - facing!.y * edgeArrowHeadLength},
        end,
        ...(turn ? {turns: [{start, end, axis: facing!, lead: true, band: turn.band}]} : {}),
      }
    : finishArrow(start, control1, control2, end)
  // The boundaries holding either end: the route may run inside them, and crosses their outlines to leave or enter.
  const own = new Set([...holding(boundaries, from), ...holding(boundaries, target)])
  const keeps = (samples: readonly Point[]) => respectsBoundaries(samples, boundaries, own)
  const directKeeps = !boundaries.length || keeps(sampleSpline(s ?? [start, control1, control2, end], 4).concat(direct.base))
  if (!obstacles.length && style === 'curved' && directKeeps) return direct
  const length =
    Math.hypot(control1.x - start.x, control1.y - start.y) +
    Math.hypot(control2.x - control1.x, control2.y - control1.y) +
    Math.hypot(end.x - control2.x, end.y - control2.y)
  const left = Math.min(start.x, control1.x, control2.x, end.x) - 1
  const right = Math.max(start.x, control1.x, control2.x, end.x) + 1
  const top = Math.min(start.y, control1.y, control2.y, end.y) - 1
  const bottom = Math.max(start.y, control1.y, control2.y, end.y) + 1
  const intersects = obstacles.some(box => {
    if (s) return sampleSpline(s, 4).some(point => contains(box, point, 1))
    if (box.x > right || box.x + box.width < left || box.y > bottom || box.y + box.height < top) return false
    for (let step = 0, count = Math.max(1, Math.ceil(length / 4)); step <= count; step++) {
      const t = step / count,
        rest = 1 - t
      if (
        contains(
          box,
          {
            x: rest ** 3 * start.x + 3 * rest ** 2 * t * control1.x + 3 * rest * t ** 2 * control2.x + t ** 3 * end.x,
            y: rest ** 3 * start.y + 3 * rest ** 2 * t * control1.y + 3 * rest * t ** 2 * control2.y + t ** 3 * end.y,
          },
          1,
        )
      ) {
        return true
      }
    }
    return false
  })
  if (!intersects && style === 'curved' && directKeeps) return direct
  // Down past a card in the way: drafted like a graph route around cards, through the corridor between columns.
  if (s && style === 'curved') {
    const corridor = corridorRoute(
      start,
      end,
      obstacles,
      cards,
      edgeArrowHeadLength,
      [tracks[0] ?? 0, tracks[1] ?? 0],
      outset,
      lane,
      route => keeps(sampleSpline(route, 4)),
    )
    if (corridor) return corridor
  }
  const contacts = {
    source: [
      {point: start, direction: {x: fromX, y: fromY}},
      {point: {x: from.x, y: from.y + from.height / 2}, direction: {x: -1, y: 0}},
      {point: {x: from.x + from.width, y: from.y + from.height / 2}, direction: {x: 1, y: 0}},
    ],
    target: [
      {point: end, direction: {x: toX, y: toY}},
      {point: {x: to.x, y: to.y + to.height / 2}, direction: {x: -1, y: 0}},
      {point: {x: to.x + to.width, y: to.y + to.height / 2}, direction: {x: 1, y: 0}},
    ],
  }
  return (
    aroundCards([from, to, ...obstacles], obstacles, contacts, style, {boundaries, own, keeps}) ??
    leastOverlap(obstacles, contacts, {route: direct, samples: sampleSpline(s ?? [start, control1, control2, end], overlapSpacing)})
  )
}
