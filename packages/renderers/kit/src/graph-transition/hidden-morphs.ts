// Morphs that would run one route along another drawn differently.
import type {Point} from '../edge-arrows.js'
import type {GraphLayout} from '../layout.js'
import {courseIndex} from '../routes/courses.js'
import type {Spline} from '../splines.js'
import {directRoute, interpolate, morphRoute, smoothJoins} from './morph.js'
import {samePoint} from '../tolerance.js'
import {compareIds} from '@githubnext/projections-renderer-sdk/order'

/**
 * Routes whose morph from one layout to the next would run along a route drawn differently (`drawn`, by route key) and
 * sharing a card with it, at some point of the move: each layout keeps them apart, but interpolated, two leaving or
 * entering one card can meet on one course and one hides the other. One route of every such pair is redrawn instead,
 * chosen alike whichever way the move runs: changed routes before unchanged ones, then those meeting the most, then by
 * key. Routes already in `redraw` are left out. Samples the move as `mixes`.
 */
export function hiddenMorphs(
  before: GraphLayout,
  after: GraphLayout,
  ends: ReadonlyMap<string, {from: string; to: string}>,
  axis: Point,
  drawn: ReadonlyMap<string, string>,
  redraw: ReadonlySet<string>,
  mixes: readonly number[],
): Set<string> {
  const found = new Set<string>()
  // Each route this can morph: in both layouts, between known ends, drawn some known way, not redrawn already.
  const routes = new Map(
    [...before.routes].flatMap(([key, a]) => {
      const b = after.routes.get(key),
        edge = ends.get(key),
        drawing = drawn.get(key)
      return b && edge && drawing !== undefined && !redraw.has(key) ? [[key, {a, b, edge, drawing}] as const] : []
    }),
  )
  const centre = (id: string, mix: number): Point | undefined => {
    const from = before.points.get(id),
      to = after.points.get(id)
    return from && to ? {x: interpolate(from.x, to.x, mix), y: interpolate(from.y, to.y, mix)} : undefined
  }
  const morphAt = (key: string, mix: number) => {
    const route = routes.get(key)
    if (!route) return []
    const source = centre(route.edge.from, mix),
      target = centre(route.edge.to, mix)
    const direct = source && target ? directRoute(key, before, after, mix, source, target, axis) : undefined
    return direct ?? smoothJoins(morphRoute(route.a, route.b, mix))
  }
  // Routes the move leaves where they are (their own course, and both their cards, held) run where they run at rest, where
  // the router kept them apart: only a route that moves can come to lie on another.
  const held = (id: string) => {
    const from = before.points.get(id),
      to = after.points.get(id)
    return !!from && !!to && samePoint(from, to)
  }
  const still = ({a, b, edge}: {a: Spline; b: Spline; edge: {from: string; to: string}}) =>
    held(edge.from) &&
    held(edge.to) &&
    a.length === b.length &&
    a.every((point, index) => {
      const other = b[index]
      return other !== undefined && samePoint(point, other)
    })
  // Pairs that can meet: drawn differently, sharing a card (routes leaving or entering it together), not both still.
  const partners = new Map<string, Set<string>>()
  const entries = [...routes]
  for (const [index, [a, p]] of entries.entries()) {
    for (const [b, q] of entries.slice(index + 1)) {
      const sharing = p.edge.from === q.edge.from || p.edge.from === q.edge.to || p.edge.to === q.edge.from || p.edge.to === q.edge.to
      if (!sharing || p.drawing === q.drawing || (still(p) && still(q))) continue
      partners.set(a, (partners.get(a) ?? new Set()).add(b))
      partners.set(b, (partners.get(b) ?? new Set()).add(a))
    }
  }
  const drawingOf = (key: string) => routes.get(key)?.drawing ?? ''
  // Every pair that meets somewhere in the move, before any is redrawn, so the choice can't depend on which way it runs.
  const conflicts = new Map<string, Set<string>>()
  for (const mix of mixes) {
    const index = courseIndex<string>(drawingOf)
    for (const key of partners.keys()) index.set(key, morphAt(key, mix))
    for (const [a, near] of partners) {
      for (const b of index.along(a, other => near.has(other))) {
        conflicts.set(a, (conflicts.get(a) ?? new Set()).add(b))
        conflicts.set(b, (conflicts.get(b) ?? new Set()).add(a))
      }
    }
  }
  // Redrawn in a stable order: changed routes before unchanged ones, then those meeting the most, then by key.
  const order = [...conflicts.keys()].toSorted(
    (a, b) =>
      Number(drawingOf(a) === 'unchanged') - Number(drawingOf(b) === 'unchanged') ||
      (conflicts.get(b)?.size ?? 0) - (conflicts.get(a)?.size ?? 0) ||
      compareIds(a, b),
  )
  for (const key of order) {
    if ([...(conflicts.get(key) ?? [])].some(other => !found.has(other))) found.add(key)
  }
  return found
}
