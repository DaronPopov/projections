// A `boxEdge` arrow round the cards in its way on their grid, or, when none clears them, the one that overlaps them least.
import {arrowHeadLength} from '../arrowhead.js'
import type {ArrowBox, Point} from '../edge-arrows.js'
import {sampleSpline} from '../splines.js'
import type {ArrowBoundary} from './boundaries.js'
import type {BlockedBoxEdge, BoxEdge} from './box-edge.js'
import {contains} from './boxes.js'
import {flowingRoute} from './flowing.js'
import {routeAroundCards} from './grid.js'
import {finishArrow, roundedRoute} from './paths.js'

/** How far apart a blocked route's candidates are sampled to tell which cards they cross, in px along the curve. */
export const overlapSpacing = 2

/** Where an arrow may leave or arrive on a card's box, and the direction it goes from there. */
export interface Contact {
  point: Point
  direction: Point
}

/** The places an arrow may leave its source and arrive at its target, the preferred first. */
export interface Contacts {
  source: readonly Contact[]
  target: readonly Contact[]
}

/**
 * The arrow round `boxes` on their grid (see `routeAroundCards`), flowing (`curved`) or with rounded corners, from the
 * first contacts that have a course: keeping to the boundaries, and failing that round the cards alone. Undefined
 * when no course clears the cards.
 */
export function aroundCards(
  boxes: ArrowBox[],
  obstacles: ArrowBox[],
  contacts: Contacts,
  style: 'curved' | 'orthogonal',
  {
    boundaries,
    own,
    keeps,
  }: {boundaries: readonly ArrowBoundary[]; own: ReadonlySet<ArrowBoundary>; keeps: (samples: readonly Point[]) => boolean},
): BoxEdge | undefined {
  for (const kept of boundaries.length ? [boundaries, []] : [[]]) {
    for (const target of contacts.target) {
      for (const source of contacts.source) {
        const route = routeAroundCards(source.point, target.point, source.direction, target.direction, boxes, kept, own)
        if (!route) continue
        const base = {x: target.point.x + target.direction.x * arrowHeadLength, y: target.point.y + target.direction.y * arrowHeadLength}
        const flowing =
          style === 'curved'
            ? flowingRoute(route, base, source.direction, target.direction, obstacles, samples => !kept.length || keeps(samples))
            : undefined
        return {
          // Corners kept tight beside a boundary's outline, so a rounded corner never cuts across its gutter.
          d: flowing ?? roundedRoute(route, base, style === 'orthogonal' || kept.length ? 8 : 36),
          start: source.point,
          end: target.point,
          base,
        }
      }
    }
  }
  return undefined
}

/**
 * Nothing clears the cards: the direct arrow, or one from another side, whichever overlaps the obstacles least. Each
 * is sampled every `overlapSpacing` px along its curve, so no card it crosses falls between two samples.
 */
export function leastOverlap(
  obstacles: readonly ArrowBox[],
  contacts: Contacts,
  direct: {route: BoxEdge; samples: Point[]},
): BlockedBoxEdge {
  const candidates = [direct]
  for (const target of contacts.target) {
    for (const source of contacts.source) {
      const reach = Math.min(64, Math.max(18, Math.hypot(target.point.x - source.point.x, target.point.y - source.point.y) * 0.35))
      const c1 = {x: source.point.x + source.direction.x * reach, y: source.point.y + source.direction.y * reach}
      const c2 = {x: target.point.x + target.direction.x * reach, y: target.point.y + target.direction.y * reach}
      candidates.push({
        route: finishArrow(source.point, c1, c2, target.point),
        samples: sampleSpline([source.point, c1, c2, target.point], overlapSpacing),
      })
    }
  }
  const scored = candidates.map(({route, samples}) => {
    const crossed = obstacles.flatMap((box, index) => (samples.some(point => contains(box, point)) ? [index] : []))
    const inside = samples.filter(point => obstacles.some(box => contains(box, point))).length
    return {route, crossed, inside}
  })
  const least = scored.reduce((best, next) =>
    next.crossed.length < best.crossed.length || (next.crossed.length === best.crossed.length && next.inside < best.inside) ? next : best,
  )
  return {blocked: true, least: least.route, crossed: least.crossed}
}
