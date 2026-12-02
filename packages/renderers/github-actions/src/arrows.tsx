// An arrow per start and per need, under the cards, its head on the card it reaches.
import {arrowEnding, classifyChange, isChanged, splinePath, type GraphLayout} from '@githubnext/projections-renderer-kit'
import type {Relationship} from '@githubnext/projections-schemas'
import type {EntityChange} from '@githubnext/projections-renderer-sdk/presentation'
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
        const change = (side === 'diff' || emphasis > 0.01 ? linkChange(link) : undefined) ?? 'unchanged'
        return (
          <g
            key={link.key}
            className="gha-arrow"
            data-entity-id={row.id}
            data-kind={revision(row, link.part ?? side).kind}
            {...(change !== 'unchanged' ? {'data-change': change} : {})}
            style={style}
          >
            <path className="gha-arrow-shaft" data-projections-edge="line" d={splinePath(ending.shaft)} />
            <path className="gha-arrow-head" data-projections-edge="fill" d={ending.head} />
          </g>
        )
      })}
      {layout.junctions.map(point => (
        <circle key={`${point.x},${point.y}`} className="gha-junction" cx={point.x} cy={point.y} r={3} />
      ))}
    </svg>
  )
}
