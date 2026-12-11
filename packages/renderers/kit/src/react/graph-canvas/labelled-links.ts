// The graph canvas's edge labels (#739): its links labelled by the kit's rule (`kindsAmbiguous`), each labelled pair
// merged into one route, and the labels placed.
import {declaredKindLabels, edgeLabels, type EdgeLabel, type LabelledEdge} from '../../graph-canvas/edge-labels.js'
import {
  canvasTextMeasure,
  endpointHidden,
  placeEdgeLabels,
  type LabelBox,
  type PlacedEdgeLabel,
} from '../../graph-canvas/edge-label-placement.js'
import {cardBox, drawnEdge, edgeEnd} from '../../graph-canvas/edges.js'
import {cardBorderOutset, type BorderWidths} from '../../border.js'
import {interpolateSpline, type Spline} from '../../splines.js'
import type {GraphTransition, TransitionBlock, TransitionNode} from '../../graph-transition.js'
import type {ComparisonModel} from '../../model.js'
import {drawnLinks, type DrawnLink} from './graph-link.js'
import type {Drawing} from './drawing.js'

/** What the canvas draws for its edge labels: its links (each labelled pair merged into one), and the labels placed and left out. */
export interface LabelledLinks {
  links: DrawnLink[]
  placed: PlacedEdgeLabel[]
  hidden: EdgeLabel[]
  /**
   * Each label's opacity, by its key: the least present relationship's between its two cards, so it fades in and out with
   * the ambiguity it answers.
   */
  opacities: ReadonlyMap<string, number>
}

/** A box from its centre and size, as a node or tray gives it. */
function centredBox(item: {x: number; y: number; width: number; height: number}): LabelBox {
  return {x: item.x - item.width / 2, y: item.y - item.height / 2, width: item.width, height: item.height}
}

/** What `labelLinks` reads of the canvas. */
export interface LabelContext {
  /** Whether the diff is drawn, whose labels take their relationships' change hues. */
  comparing: boolean
  model: Pick<ComparisonModel, 'relationships' | 'entityRow' | 'before' | 'after'>
  nodes: readonly TransitionNode[]
  nodeById: ReadonlyMap<string, TransitionNode>
  blocks: readonly TransitionBlock[]
  blockOf: ReadonlyMap<string, TransitionBlock>
  borders: BorderWidths
  /** Labels left out throughout the transition (`endpointHidden`). */
  hidden?: ReadonlySet<string> | undefined
}

/**
 * The kinds of the relationships drawn in a frame between each pair of cards (as `JSON.stringify([from, to])`): those
 * shown at all, so a pair is labelled only while its kinds are drawn together (a wait that arrives later labels its pair
 * as it arrives, and none at the end it is absent from).
 */
function drawnKindsBetween(links: readonly DrawnLink[]): Map<string, Set<string>> {
  const kinds = new Map<string, Set<string>>()
  for (const {edge, relationship} of links) {
    const pair = JSON.stringify([edge.fromId, edge.toId])
    kinds.set(pair, (kinds.get(pair) ?? new Set()).add(relationship.kind))
  }
  return kinds
}

/**
 * Routes averaged, each weighted by how present its relationship is: relationships merged into one route run between
 * where each ran, and one arriving or leaving draws the route toward its own as it does, never with a jump.
 */
function weightedRoute(routes: readonly {points: Spline; weight: number}[]): Spline | undefined {
  let route: Spline | undefined
  let total = 0
  for (const {points, weight} of routes) {
    total += weight
    route = route === undefined ? points : interpolateSpline(route, points, total > 0 ? weight / total : 0)
  }
  return route
}

/**
 * The links labelled by the kit's rule (`edgeLabels` on the links shown, then `placeEdgeLabels` against the shown
 * cards, trays and boundary outlines): each labelled pair is drawn as one route, its carrier's (`EdgeLabel.key`),
 * running between theirs and named for all of them. A label is as present as the least present relationship between
 * its cards (`LabelledLinks.opacities`). With no pair to label, the links are drawn as they are.
 */
export function labelLinks(links: readonly DrawnLink[], context: LabelContext): LabelledLinks {
  const {model, nodeById, blockOf} = context
  const shownLinks = links.filter(link => link.edge.opacity > 0)
  const between = drawnKindsBetween(shownLinks)
  const edges: LabelledEdge[] = shownLinks.map(({edge, relationship, change}) => ({
    key: edge.key,
    fromId: edge.fromId,
    toId: edge.toId,
    kind: relationship.kind,
    change,
  }))
  const {labels, merged} = edgeLabels(edges, {
    comparing: context.comparing,
    kindsBetween: (from, to) => between.get(JSON.stringify([from, to]))?.size ?? 0,
    kindLabel: declaredKindLabels(model),
  })
  if (!labels.length) return {links: [...links], placed: [], hidden: [], opacities: new Map()}
  const byKey = new Map(links.map(link => [link.edge.key, link]))
  const opacityOf = (key: string) => byKey.get(key)?.edge.opacity ?? 0
  // A label's carrier runs between the routes it stands for.
  const carriers = new Map(
    labels.flatMap(label => {
      const link = byKey.get(label.key)
      const from = link && nodeById.get(link.edge.fromId)
      const to = link && nodeById.get(link.edge.toId)
      const points = weightedRoute(
        label.members.flatMap(member => {
          const found = byKey.get(member)?.edge.points
          return found ? [{points: found, weight: opacityOf(member)}] : []
        }),
      )
      if (!link || !from || !to || !points) return []
      const ends = [edgeEnd(from, blockOf.get(from.id)), edgeEnd(to, blockOf.get(to.id))] as const
      // Its tooltip and accessible name name every relationship it draws.
      const name = label.members.flatMap(member => byKey.get(member)?.name ?? []).join('; ')
      return [[label.key, {...link, name, arrow: drawnEdge({points}, ...ends, cardBorderOutset(context.borders))}] as const]
    }),
  )
  // Every label of a pair fades with the pair's least present relationship: the ambiguity they answer.
  const pairOpacity = new Map<string, number>()
  for (const {edge} of shownLinks) {
    const pair = JSON.stringify([edge.fromId, edge.toId])
    pairOpacity.set(pair, Math.min(pairOpacity.get(pair) ?? 1, edge.opacity))
  }
  const opacities = new Map(
    labels.map(label => {
      const edge = byKey.get(label.key)?.edge
      return [label.key, edge ? (pairOpacity.get(JSON.stringify([edge.fromId, edge.toId])) ?? 0) : 0]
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
      ...(context.hidden ? {hidden: context.hidden} : {}),
    },
  )
  return {links: drawn, placed, hidden, opacities}
}

/**
 * The labels left out throughout an animated transition: those with no room at either endpoint layout
 * (`endpointHidden`), so a label never appears and vanishes while cards reflow between them.
 */
export function transitionHidden(
  transition: GraphTransition,
  context: Omit<LabelContext, 'nodes' | 'nodeById' | 'blocks' | 'blockOf' | 'hidden'> & {
    drawing: Drawing
    labelsIn: Parameters<typeof drawnLinks>[3]
  },
): Set<string> {
  return endpointHidden(
    [0, 1].map(progress => {
      const frame = transition(progress)
      const nodeById = new Map(frame.nodes.map(node => [node.id, node]))
      const blockOf = new Map(frame.blocks.flatMap(block => block.members.map(id => [id, block] as const)))
      const edges = frame.edges.filter(edge => !edge.containment && nodeById.has(edge.fromId) && nodeById.has(edge.toId))
      const links = drawnLinks(edges, nodeById, context.drawing, context.labelsIn, context.borders, blockOf)
      return labelLinks(links, {...context, nodes: frame.nodes, nodeById, blocks: frame.blocks, blockOf})
    }),
  )
}
