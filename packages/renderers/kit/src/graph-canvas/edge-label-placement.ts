// Edge labels (#739): each label placed on its route, clear of cards, other labels, lines and outlines.
import type {Point} from '../edge-arrows.js'
import {sampleSpline, type Spline} from '../splines.js'
import {edgeLabelMetrics} from '../constants.js'
import type {EdgeLabel} from './edge-labels.js'
import {centres} from './edge-label-runs.js'

/** A box in layout units. */
export interface LabelBox {
  x: number
  y: number
  width: number
  height: number
}

/** A label placed on its route as a pill. */
export interface PlacedEdgeLabel {
  label: EdgeLabel
  box: LabelBox
  /** Where its text is centred: on its route. */
  centre: Point
}

/** Measures the pill's text, in layout units. */
export type TextMeasure = (text: string) => number

/** The kit's estimate of the pill's text width: the prose advance per character (`edgeLabelMetrics`). */
const estimate: TextMeasure = text => text.length * edgeLabelMetrics.advance

const measures = new Map<string, TextMeasure>()

/**
 * The pill's text width as the page draws it: measured on a canvas in the theme's extra-small sans, once per font,
 * else (outside a browser) the kit's estimate.
 */
export function canvasTextMeasure(): TextMeasure {
  if (typeof document === 'undefined') return estimate
  const style = getComputedStyle(document.documentElement)
  const size = style.getPropertyValue('--projections-font-size-xs').trim() || '12px'
  const font = `${size} ${style.getPropertyValue('--projections-font-family').trim() || 'sans-serif'}`
  const known = measures.get(font)
  if (known) return known
  const context = document.createElement('canvas').getContext('2d')
  if (!context) return estimate
  const measure: TextMeasure = text => {
    context.font = font
    return context.measureText(text).width
  }
  measures.set(font, measure)
  return measure
}

/** A pill's size for its text: whole units, so its box's edges land on whole pixels at 1×. */
export function pillSize(label: Pick<EdgeLabel, 'parts'>, measure: TextMeasure = estimate): {width: number; height: number} {
  const {inset, height} = edgeLabelMetrics
  const text = label.parts.reduce((width, part) => width + measure(part.text), 0)
  return {width: Math.ceil(text + inset * 2), height}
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
   * Labels, by key, left out throughout a transition (`endpointHidden`), so a label doesn't appear and vanish as room
   * opens and closes while cards reflow.
   */
  hidden?: ReadonlySet<string>
}

/**
 * Places each label on its route. A label is a pill centred on its route's longest straight run, sliding along it and
 * then trying shorter runs (or, on a route with no straight run long enough, points along its curve from the middle
 * out), at the first place where it keeps `edgeLabelMetrics.gap` from every card and every label already placed,
 * covers no other relationship's line and crosses no boundary's outline. Labels are placed by key, so a frame places
 * them the same way every time. A label with no such place is never shrunk: it is left out (`hidden`), and the drawing
 * says so.
 */
export function placeEdgeLabels(
  requests: readonly EdgeLabelRequest[],
  obstacles: EdgeLabelObstacles,
): {placed: PlacedEdgeLabel[]; hidden: EdgeLabel[]} {
  const {gap, sampleSpacing} = edgeLabelMetrics
  const measure = obstacles.measure ?? estimate
  const outlines = obstacles.outlines ?? []
  const samples = [...obstacles.lines].map(([key, route]) => ({key, points: sampleSpline(route, sampleSpacing)}))
  const placed: PlacedEdgeLabel[] = []
  const hidden: EdgeLabel[] = []
  const order = requests.toSorted((a, b) => a.label.key.localeCompare(b.label.key))
  const fits = (box: LabelBox, own: ReadonlySet<string>) =>
    !obstacles.cards.some(card => near(box, card, gap)) &&
    !placed.some(other => near(box, other.box, gap)) &&
    outlines.every(outline => within(box, outline) || !near(box, outline, 0)) &&
    !samples.some(line => !own.has(line.key) && line.points.some(point => inside(point, box)))
  for (const request of order) {
    if (obstacles.hidden?.has(request.label.key)) {
      hidden.push(request.label)
      continue
    }
    const own = new Set(request.label.members)
    const size = pillSize(request.label, measure)
    const pill = centres(request.route, size)
      .map(centre => ({
        centre,
        box: {x: Math.round(centre.x - size.width / 2), y: Math.round(centre.y - size.height / 2), ...size},
      }))
      .find(candidate => fits(candidate.box, own))
    if (pill) placed.push({label: request.label, ...pill})
    else hidden.push(request.label)
  }
  return {placed, hidden}
}

/**
 * The labels left out at either of a transition's endpoint layouts (`placeEdgeLabels` at progress 0 and 1), as
 * `EdgeLabelObstacles.hidden`: one left out at either end is left out throughout.
 */
export function endpointHidden(endpoints: readonly {hidden: readonly EdgeLabel[]}[]): Set<string> {
  return new Set(endpoints.flatMap(({hidden}) => hidden.map(label => label.key)))
}
