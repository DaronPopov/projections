// The graph canvas's edge labels (design study, #739): its links labelled, parallel ones merged, and their labels placed.
import {edgeLabels, type EdgeLabel, type EdgeLabelKey, type EdgeLabelStudy, type LabelledEdge} from '../../graph-canvas/edge-labels.js'
import {
  canvasTextMeasure,
  compactShapes,
  placeEdgeLabels,
  type LabelBox,
  type PlacedEdgeLabel,
  type ShapeLimit,
} from '../../graph-canvas/edge-label-placement.js'
import {kindsBetween} from '../../graph-canvas/relationship-fields.js'
import {relationshipLines} from '../../diff/relationship-lines.js'
import {cardBox, drawnEdge, edgeEnd} from '../../graph-canvas/edges.js'
import {cardBorderOutset, type BorderWidths} from '../../border.js'
import {interpolateSpline, type Spline} from '../../splines.js'
import type {GraphFrame, GraphTransition, TransitionBlock, TransitionNode} from '../../graph-transition.js'
import type {ComparisonModel} from '../../model.js'
import type {GraphCanvasProps} from './props.js'
import {drawnLinks, type DrawnLink} from './graph-link.js'
import type {Drawing} from './drawing.js'

/** What the canvas draws for its edge labels: its links (parallel ones merged), the placed labels and the key's. */
export interface LabelledLinks {
  links: DrawnLink[]
  placed: PlacedEdgeLabel[]
  hidden: EdgeLabel[]
  keys: EdgeLabelKey[]
}

/** The kinds of relationship a drawing draws, in either revision: its routed relationships' (not containment). */
export function drawnKinds(frame: GraphFrame): number {
  return new Set(frame.edges.filter(edge => !edge.containment).flatMap(edge => (edge.after ?? edge.before)?.kind ?? [])).size
}

/** The average of routes, so relationships merged into one route run between where each ran. */
function middleRoute(routes: readonly Spline[]): Spline | undefined {
  const [first, ...rest] = routes
  return first && rest.reduce((route, next, index) => interpolateSpline(route, next, 1 / (index + 2)), first)
}

/** A box from its centre and size, as a node or tray gives it. */
function centredBox(item: {x: number; y: number; width: number; height: number}): LabelBox {
  return {x: item.x - item.width / 2, y: item.y - item.height / 2, width: item.width, height: item.height}
}

/**
 * The links labelled under `study` (`edgeLabels`, then `placeEdgeLabels` against the shown cards, trays and boundary
 * outlines): with parallel ones merged, the carrier's route runs midway between theirs.
 */
export function labelLinks(
  links: readonly DrawnLink[],
  study: EdgeLabelStudy,
  context: {
    props: Pick<
      GraphCanvasProps,
      'comparing' | 'relationshipColor' | 'relationshipKindName' | 'relationshipKindLabel' | 'changedRelationshipFields'
    >
    model: Pick<ComparisonModel, 'relationships' | 'entityRow'>
    kinds: number
    nodes: readonly TransitionNode[]
    nodeById: ReadonlyMap<string, TransitionNode>
    blocks: readonly TransitionBlock[]
    blockOf: ReadonlyMap<string, TransitionBlock>
    borders: BorderWidths
    /** The most each label may be through the transition (`compactShapes`). */
    limits?: ReadonlyMap<string, ShapeLimit> | undefined
  },
): LabelledLinks {
  if (study.scope === 'off') return {links: [...links], placed: [], hidden: [], keys: []}
  const {props, model, nodeById, blockOf} = context
  const pick = props.changedRelationshipFields === false ? undefined : (props.changedRelationshipFields ?? relationshipLines)
  const between = kindsBetween(model)
  const edges: LabelledEdge[] = links.map(({edge, relationship, change}) => ({
    key: edge.key,
    fromId: edge.fromId,
    toId: edge.toId,
    kind: relationship.kind,
    change,
    fields: change === 'modified' ? pick?.(edge) : undefined,
  }))
  const {labels, merged, key} = edgeLabels(edges, study, {
    comparing: props.comparing,
    kinds: context.kinds,
    kindsShown: props.relationshipColor !== undefined,
    kindsBetween: (from, to) => between.get(JSON.stringify([from, to]))?.size ?? 0,
    ...(props.relationshipKindName ? {nameOf: props.relationshipKindName} : {}),
    ...(props.relationshipKindLabel ? {kindLabel: props.relationshipKindLabel} : {}),
  })
  const byKey = new Map(links.map(link => [link.edge.key, link]))
  const routesOf = (keys: readonly string[]): Spline[] =>
    keys.flatMap(member => {
      const points = byKey.get(member)?.edge.points
      return points ? [points] : []
    })
  // A merged label's carrier runs midway between the routes it stands for.
  const carriers = new Map(
    labels.flatMap(label => {
      const link = byKey.get(label.key)
      const from = link && nodeById.get(link.edge.fromId)
      const to = link && nodeById.get(link.edge.toId)
      const points = middleRoute(routesOf(label.members))
      if (label.members.length < 2 || !link || !from || !to || !points) return []
      const ends = [edgeEnd(from, blockOf.get(from.id)), edgeEnd(to, blockOf.get(to.id))] as const
      return [[label.key, {...link, arrow: drawnEdge({points}, ...ends, cardBorderOutset(context.borders))}] as const]
    }),
  )
  const drawn = links.filter(link => !merged.has(link.edge.key)).map(link => carriers.get(link.edge.key) ?? link)
  const shown = context.nodes.filter(node => node.opacity > 0)
  const routes = new Map(drawn.map(link => [link.edge.key, link.arrow.shaft]))
  const {placed, hidden} = placeEdgeLabels(
    labels.flatMap(label => {
      const route = routes.get(label.key)
      return route ? [{label, route}] : []
    }),
    {
      cards: [...shown.filter(node => !node.group).map(cardBox), ...context.blocks.map(centredBox)],
      outlines: shown.filter(node => node.group).map(centredBox),
      lines: routes,
      measure: canvasTextMeasure(),
      ...(context.limits ? {limits: context.limits} : {}),
    },
    study.fallback,
  )
  return {links: drawn, placed, hidden, keys: key}
}

/**
 * The most each label may be through an animated transition: its most compact shape at either endpoint layout
 * (`compactShapes`), so a label never flips between pill and marker while cards reflow between them.
 */
export function endpointLimits(
  transition: GraphTransition,
  study: EdgeLabelStudy,
  context: Omit<Parameters<typeof labelLinks>[2], 'nodes' | 'nodeById' | 'blocks' | 'blockOf' | 'limits'> & {
    drawing: Drawing
    labelsIn: Parameters<typeof drawnLinks>[3]
  },
): Map<string, ShapeLimit> | undefined {
  if (study.scope === 'off') return undefined
  return compactShapes(
    [0, 1].map(progress => {
      const frame = transition(progress)
      const nodeById = new Map(frame.nodes.map(node => [node.id, node]))
      const blockOf = new Map(frame.blocks.flatMap(block => block.members.map(id => [id, block] as const)))
      const edges = frame.edges.filter(edge => !edge.containment && nodeById.has(edge.fromId) && nodeById.has(edge.toId))
      const links = drawnLinks(edges, nodeById, context.drawing, context.labelsIn, context.borders, blockOf)
      return labelLinks(links, study, {...context, nodes: frame.nodes, nodeById, blocks: frame.blocks, blockOf})
    }),
  )
}
