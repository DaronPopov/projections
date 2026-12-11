// An arrow per start and per need, under the cards, its head on the card it reaches.
import {
  arrowEnding,
  changedEnds,
  classifyChange,
  crossedCards,
  edgeLabelStudy,
  labelRoutes,
  relationshipLines,
  type RoutedEdge,
  type GraphLayout,
  isChanged,
  isDrawn,
  routeMark,
  type RouteObstacle,
  splinePath,
} from '@githubnext/projections-renderer-kit'
import type {Relationship} from '@githubnext/projections-schemas'
import type {EntityChange} from '@githubnext/projections-renderer-sdk/presentation'
import {EdgeLabelLayer} from '@githubnext/projections-renderer-kit/react'
import {revision, type Side} from './model.js'
import type {Size, Style} from './stage.js'

/**
 * A drawn relationship: its row, and its endpoints as the rows that present them. One the diff shows rewired between
 * other jobs is two parts, its old one removed and its new one added, keyed `<id>:before` and `<id>:after`.
 */
export interface Link {
  row: EntityChange<Relationship>
  key: string
  from: string
  to: string
  part?: 'before' | 'after'
}

/** A link's change: a rewired part's is its side's, any other its row's. */
export function linkChange(link: Link): string | undefined {
  if (link.part !== undefined) return link.part === 'before' ? 'removed' : 'added'
  return isChanged(link.row) ? classifyChange(link.row) : undefined
}

/**
 * The cards a changed link starts or ends at (the kit's `changedEnds`): a need that arrives, leaves or is rewired is
 * read at the jobs it joins, so they count among what the picture draws as changes (`EntityCard`'s `joinsChanges`).
 */
export function changedLinkEnds(links: readonly Link[], comparing: boolean): ReadonlySet<string> {
  if (!comparing) return new Set()
  return changedEnds(
    links.map(link => ({
      id: link.key,
      status: linkChange(link) === undefined ? 'unchanged' : 'modified',
      fromId: link.from,
      toId: link.to,
    })),
  )
}

/** A relationship kind in words, for edge labels, read along the arrow: a job `needed by` the next, a trigger that `starts` it. */
const kindNames: Readonly<Record<string, string>> = {precedes: 'needed by', triggers: 'starts'}

/** Edge labels (design study, the kit's `labelRoutes`) for the arrows as routed. */
function arrowLabels(links: readonly Link[], layout: GraphLayout, cards: readonly RouteObstacle[], side: Side) {
  const edges: RoutedEdge[] = links.flatMap(link => {
    const route = layout.routes.get(link.key)
    if (!route || route.length < 4) return []
    const change = linkChange(link) ?? 'unchanged'
    return [
      {
        key: link.key,
        fromId: link.from,
        toId: link.to,
        kind: revision(link.row, link.part ?? side).kind,
        kinds: [link.row.before?.kind, link.row.after?.kind].filter((kind): kind is string => kind !== undefined),
        change,
        fields: change === 'modified' ? relationshipLines(link.row) : undefined,
        route,
      },
    ]
  })
  const boxes = cards.map(card => ({x: card.x - card.width / 2, y: card.y - card.height / 2, width: card.width, height: card.height}))
  return labelRoutes(edges, edgeLabelStudy(), boxes, {comparing: side === 'diff', nameOf: kind => kindNames[kind] ?? kind})
}

export function Arrows({
  layout,
  sizes,
  links,
  side,
  strength,
}: {
  layout: GraphLayout
  sizes: ReadonlyMap<string, Size>
  links: readonly Link[]
  side: Side
  strength: (row: EntityChange<Relationship>) => number
}) {
  // The cards an arrow could cross, for its route's marker (`routeMark`).
  const cards: RouteObstacle[] = [...sizes].flatMap(([id, size]) => {
    const point = layout.points.get(id)
    return point && !layout.groups.has(id) ? [{id, x: point.x, y: point.y, width: size.width, height: size.height}] : []
  })
  return (
    <svg className="gha-arrows" width={layout.width} height={layout.height} aria-hidden="true">
      {links.map(link => {
        const {row, to: target} = link
        const route = layout.routes.get(link.key)
        const point = layout.points.get(target)
        const size = sizes.get(target)
        if (!route || route.length < 4 || !point || !size) return null
        const ending = arrowEnding(route, {
          x: point.x - size.width / 2,
          y: point.y - size.height / 2,
          width: size.width,
          height: size.height,
        })
        const emphasis = strength(row)
        const style: Style = {'--emphasis': emphasis}
        // The diff always marks a change (a removed need stays dashed), its hue fading with highlighting off.
        const change = (side === 'diff' || isDrawn(emphasis) ? linkChange(link) : undefined) ?? 'unchanged'
        return (
          <g
            key={link.key}
            className="gha-arrow"
            data-entity-id={row.id}
            data-kind={revision(row, link.part ?? side).kind}
            {...routeMark(crossedCards(route, cards, [link.from, link.to]))}
            {...(change !== 'unchanged' ? {'data-change': change} : {})}
            style={style}
          >
            <path className="gha-arrow-shaft" data-projections-edge="line" d={splinePath(ending.shaft)} />
            <path className="gha-arrow-head" data-projections-edge="fill" d={ending.head} />
          </g>
        )
      })}
      <EdgeLabelLayer placed={arrowLabels(links, layout, cards, side).placed} opacityOf={() => 1} />
    </svg>
  )
}
