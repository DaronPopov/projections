// The graph canvas's edge labels (design study, #739): its links labelled, parallel ones merged, and their labels placed.
import type {EdgeLabel, EdgeLabelKey, EdgeLabelStudy, LabelledEdge, LabelBox, PlacedEdgeLabel} from '../../graph-canvas/edge-labels.js'
import {edgeLabels, placeEdgeLabels} from '../../graph-canvas/edge-labels.js'
import {kindsBetween} from '../../graph-canvas/relationship-fields.js'
import {relationshipLines} from '../../diff/relationship-lines.js'
import {cardBox, drawnEdge, edgeEnd} from '../../graph-canvas/edges.js'
import {cardBorderOutset, type BorderWidths} from '../../border.js'
import {interpolateSpline, type Spline} from '../../splines.js'
import type {GraphFrame, TransitionBlock, TransitionNode} from '../../graph-transition.js'
import type {ComparisonModel} from '../../model.js'
import type {GraphCanvasProps} from './props.js'
import type {DrawnLink} from './graph-link.js'

/** What the canvas draws for its edge labels: its links (parallel ones merged), the placed labels and the key's. */
export interface LabelledLinks {
  links: DrawnLink[]
  placed: PlacedEdgeLabel[]
  hidden: EdgeLabel[]
  keys: EdgeLabelKey[]
}

/** The kinds of relationship a drawing draws, in either revision: its routed relationships' (not containment). */
export function drawnKinds(frame: GraphFrame): number {
  return new Set(frame.edges.filter(edge => !edge.containment).map(edge => (edge.after ?? edge.before)!.kind)).size
}

/** The average of routes, so relationships merged into one route run between where each ran. */
function middleRoute(routes: readonly Spline[]): Spline {
  return routes.slice(1).reduce((route, next, index) => interpolateSpline(route, next, 1 / (index + 2)), routes[0]!)
}

/**
 * The links labelled under `study` (`edgeLabels`, then `placeEdgeLabels` against the shown cards and trays): with
 * parallel ones merged, the carrier's route runs midway between theirs.
 */
export function labelLinks(
  links: readonly DrawnLink[],
  study: EdgeLabelStudy,
  context: {
    props: Pick<GraphCanvasProps, 'comparing' | 'relationshipColor' | 'relationshipKindName' | 'changedRelationshipFields'>
    model: Pick<ComparisonModel, 'relationships' | 'entityRow'>
    kinds: number
    nodes: readonly TransitionNode[]
    nodeById: ReadonlyMap<string, TransitionNode>
    blocks: readonly TransitionBlock[]
    blockOf: ReadonlyMap<string, TransitionBlock>
    borders: BorderWidths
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
    comparing: Boolean(props.comparing),
    kinds: context.kinds,
    kindsShown: Boolean(props.relationshipColor),
    kindsBetween: (from, to) => between.get(JSON.stringify([from, to]))?.size ?? 0,
    ...(props.relationshipKindName ? {nameOf: props.relationshipKindName} : {}),
  })
  const byKey = new Map(links.map(link => [link.edge.key, link]))
  const end = (id: string) => edgeEnd(nodeById.get(id)!, blockOf.get(id))
  // A merged label's carrier runs midway between the routes it stands for.
  const carriers = new Map(
    labels
      .filter(label => label.members.length > 1)
      .map(label => {
        const link = byKey.get(label.key)!
        const points = middleRoute(label.members.map(member => byKey.get(member)!.edge.points))
        const arrow = drawnEdge({points}, end(link.edge.fromId), end(link.edge.toId), cardBorderOutset(context.borders))
        return [label.key, {...link, arrow}] as const
      }),
  )
  const drawn = links.filter(link => !merged.has(link.edge.key)).map(link => carriers.get(link.edge.key) ?? link)
  const cards: LabelBox[] = [
    ...context.nodes.filter(node => !node.group && node.opacity > 0).map(cardBox),
    ...context.blocks.map(block => ({x: block.x - block.width / 2, y: block.y - block.height / 2, width: block.width, height: block.height})),
  ]
  const routes = new Map(drawn.map(link => [link.edge.key, link.arrow.shaft]))
  const {placed, hidden} = placeEdgeLabels(
    labels.map(label => ({label, route: routes.get(label.key)!})),
    cards,
    routes,
    study.fallback,
  )
  return {links: drawn, placed, hidden, keys: key}
}
