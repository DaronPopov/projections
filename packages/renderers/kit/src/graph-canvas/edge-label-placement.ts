// Edge labels (design study, #739): each label placed on its route, clear of cards, other labels, lines and outlines.
import type {Point} from '../edge-arrows.js'
import {sampleSpline, type Spline} from '../splines.js'
import {edgeLabelMetrics} from '../constants.js'
import {
  edgeLabels,
  type EdgeLabel,
  type EdgeLabelFallback,
  type EdgeLabelKey,
  type EdgeLabelStudy,
  type LabelledEdge,
} from './edge-labels.js'
import {centres} from './edge-label-runs.js'

/** A box in layout units. */
export interface LabelBox {
  x: number
  y: number
  width: number
  height: number
}

/** A label placed on its route: as a pill, or as its fallback marker. */
export interface PlacedEdgeLabel {
  label: EdgeLabel
  shape: 'pill' | 'marker'
  box: LabelBox
  /** Where its text is centred: on its route. */
  centre: Point
}

/** Measures a run of the pill's text, in layout units: in monospace when it is `code`, else sans. */
export type TextMeasure = (text: string, code?: boolean) => number

/** The kit's estimate of the pill's text width: the prose or code advance per character (`edgeLabelMetrics`). */
const estimate: TextMeasure = (text, code) => text.length * (code ? edgeLabelMetrics.codeAdvance : edgeLabelMetrics.advance)

const measures = new Map<string, TextMeasure>()

/**
 * The pill's text width as the page draws it: measured on a canvas in the theme's extra-small sans (or monospace, for
 * code), once per pair of fonts, else (outside a browser) the kit's estimate.
 */
export function canvasTextMeasure(): TextMeasure {
  if (typeof document === 'undefined') return estimate
  const style = getComputedStyle(document.documentElement)
  const size = style.getPropertyValue('--projections-font-size-xs').trim() || '12px'
  const sans = `${size} ${style.getPropertyValue('--projections-font-family').trim() || 'sans-serif'}`
  const mono = `${size} ${style.getPropertyValue('--projections-font-family-mono').trim() || 'monospace'}`
  const known = measures.get(`${sans}|${mono}`)
  if (known) return known
  const context = document.createElement('canvas').getContext('2d')
  if (!context) return estimate
  const measure: TextMeasure = (text, code) => {
    context.font = code ? mono : sans
    return context.measureText(text).width
  }
  measures.set(`${sans}|${mono}`, measure)
  return measure
}

/** A pill's size for its text, each part measured in its own font: whole units, so its box's edges land on whole pixels at 1×. */
export function pillSize(label: Pick<EdgeLabel, 'parts'>, measure: TextMeasure = estimate): {width: number; height: number} {
  const {inset, height} = edgeLabelMetrics
  const text = label.parts.reduce((width, part) => width + measure(part.text, part.code === true), 0)
  return {width: Math.ceil(text + inset * 2), height}
}

/** A marker's size for its text: a square chip, wider for two letters. */
function markerSize(label: EdgeLabel, measure: TextMeasure): {width: number; height: number} {
  const {inset, marker} = edgeLabelMetrics
  return {width: Math.max(marker, Math.ceil(measure(label.marker) + inset)), height: marker}
}

/** Whether two boxes come within `gap` of each other. */
function near(a: LabelBox, b: LabelBox, gap: number): boolean {
  return a.x < b.x + b.width + gap && b.x < a.x + a.width + gap && a.y < b.y + b.height + gap && b.y < a.y + a.height + gap
}

/** Whether a box lies wholly inside another. */
function within(a: LabelBox, b: LabelBox): boolean {
  return a.x >= b.x && a.y >= b.y && a.x + a.width <= b.x + b.width && a.y + a.height <= b.y + b.height
}

/** Whether a point lies inside a box. */
function inside(point: Point, box: LabelBox): boolean {
  return point.x > box.x && point.x < box.x + box.width && point.y > box.y && point.y < box.y + box.height
}

/** What `placeEdgeLabels` places: a label and the route of the relationship that carries it. */
export interface EdgeLabelRequest {
  label: EdgeLabel
  route: Spline
}

/** What a label must keep clear of (`placeEdgeLabels`). */
export interface EdgeLabelObstacles {
  /** Cards' boxes: a label keeps `edgeLabelMetrics.gap` from each. */
  cards: readonly LabelBox[]
  /** Every drawn relationship's route, by key: a label covers no line but its own. */
  lines: ReadonlyMap<string, Spline>
  /** Boundaries' outlines: a label lies wholly inside or wholly outside each, never across its outline. */
  outlines?: readonly LabelBox[]
  /** Measures the pill's text (`canvasTextMeasure`); the kit's estimate by default. */
  measure?: TextMeasure
  /**
   * The most a label may be, by its key, through a transition (`compactShapes`): `marker` never draws its pill, and
   * `hidden` draws nothing, so a label keeps one shape while cards reflow rather than flipping as room opens and closes.
   */
  limits?: ReadonlyMap<string, ShapeLimit>
}

/** The most a label may be through a transition: its marker, or nothing. */
export type ShapeLimit = 'marker' | 'hidden'

/**
 * Each label's most compact shape over a transition's endpoint layouts (`placeEdgeLabels` at progress 0 and 1), as
 * `EdgeLabelObstacles.limits`: hidden at either, hidden throughout; a marker at either, a marker throughout.
 */
export function compactShapes(
  endpoints: readonly {placed: readonly PlacedEdgeLabel[]; hidden: readonly EdgeLabel[]}[],
): Map<string, ShapeLimit> {
  const limits = new Map<string, ShapeLimit>()
  for (const {placed, hidden} of endpoints) {
    for (const label of placed) if (label.shape === 'marker' && !limits.has(label.label.key)) limits.set(label.label.key, 'marker')
    for (const label of hidden) limits.set(label.key, 'hidden')
  }
  return limits
}

/**
 * Places each label on its route (the kit's edge label rule, design study). A label is a pill centred on its route's
 * longest straight run, sliding along it and then trying shorter runs (or, on a route with no straight run long enough,
 * points along its curve from the middle out), at the first place where it keeps `edgeLabelMetrics.gap` from every card
 * and every label already placed, covers no other relationship's line and crosses no boundary's outline. Labels are
 * placed in rank order (`EdgeLabel.rank`), then by key, so a frame places them the same way every time. A label with no
 * such place is never shrunk: with `marker`, its one-letter marker is placed the same way; with `tooltip`, or with no
 * room for the marker either, it is left out (`hidden`), its relationship's tooltip naming it.
 */
export function placeEdgeLabels(
  requests: readonly EdgeLabelRequest[],
  obstacles: EdgeLabelObstacles,
  fallback: EdgeLabelFallback,
): {placed: PlacedEdgeLabel[]; hidden: EdgeLabel[]} {
  const {gap, sampleSpacing} = edgeLabelMetrics
  const measure = obstacles.measure ?? estimate
  const outlines = obstacles.outlines ?? []
  const samples = [...obstacles.lines].map(([key, route]) => ({key, points: sampleSpline(route, sampleSpacing)}))
  const placed: PlacedEdgeLabel[] = []
  const hidden: EdgeLabel[] = []
  const order = requests.toSorted((a, b) => b.label.rank - a.label.rank || a.label.key.localeCompare(b.label.key))
  const fits = (box: LabelBox, own: ReadonlySet<string>) =>
    !obstacles.cards.some(card => near(box, card, gap)) &&
    !placed.some(other => near(box, other.box, gap)) &&
    outlines.every(outline => within(box, outline) || !near(box, outline, 0)) &&
    !samples.some(line => !own.has(line.key) && line.points.some(point => inside(point, box)))
  const find = (request: EdgeLabelRequest, size: {width: number; height: number}) => {
    const own = new Set(request.label.members)
    return centres(request.route, size)
      .map(centre => ({
        centre,
        box: {x: Math.round(centre.x - size.width / 2), y: Math.round(centre.y - size.height / 2), ...size},
      }))
      .find(candidate => fits(candidate.box, own))
  }
  for (const request of order) {
    const limit = obstacles.limits?.get(request.label.key)
    if (limit === 'hidden') {
      hidden.push(request.label)
      continue
    }
    const pill = limit === 'marker' ? undefined : find(request, pillSize(request.label, measure))
    if (pill) {
      placed.push({label: request.label, shape: 'pill', ...pill})
      continue
    }
    const marker = fallback === 'marker' ? find(request, markerSize(request.label, measure)) : undefined
    if (marker) placed.push({label: request.label, shape: 'marker', ...marker})
    else hidden.push(request.label)
  }
  return {placed, hidden}
}

/** A relationship as a renderer with its own routes draws it, for `labelRoutes`. */
export interface RoutedEdge extends LabelledEdge {
  /** Its route as drawn (the shaft up to its arrowhead). */
  route: Spline
  /** The kinds of its relationship in each revision, to tell parallel pairs. */
  kinds: readonly string[]
}

/**
 * `edgeLabels` then `placeEdgeLabels` for a renderer that routes its own relationships (the dependency injection and
 * GitHub Actions renderers): the kinds it draws and the kinds joining each pair are read from `edges`. Parallel
 * relationships keep their own routes here (`each`), as such a renderer routes them.
 */
export function labelRoutes(
  edges: readonly RoutedEdge[],
  study: EdgeLabelStudy,
  cards: readonly LabelBox[],
  context: {comparing: boolean; kindsShown?: boolean; nameOf?: (kind: string) => string; measure?: TextMeasure},
): {placed: PlacedEdgeLabel[]; hidden: EdgeLabel[]; key: EdgeLabelKey[]} {
  if (study.scope === 'off') return {placed: [], hidden: [], key: []}
  const pairs = new Map<string, Set<string>>()
  for (const edge of edges) {
    const pair = JSON.stringify([edge.fromId, edge.toId])
    pairs.set(pair, new Set([...(pairs.get(pair) ?? []), ...edge.kinds]))
  }
  const {labels, key} = edgeLabels(
    edges,
    {...study, parallel: 'each'},
    {
      comparing: context.comparing,
      kinds: new Set(edges.flatMap(edge => edge.kinds)).size,
      kindsShown: context.kindsShown ?? false,
      kindsBetween: (from, to) => pairs.get(JSON.stringify([from, to]))?.size ?? 0,
      ...(context.nameOf ? {nameOf: context.nameOf} : {}),
    },
  )
  const routes = new Map(edges.map(edge => [edge.key, edge.route]))
  const requests = labels.flatMap(label => {
    const route = routes.get(label.key)
    return route ? [{label, route}] : []
  })
  const measure = context.measure ?? canvasTextMeasure()
  return {...placeEdgeLabels(requests, {cards, lines: routes, measure}, study.fallback), key}
}
