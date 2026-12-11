import {
  arrowHeadStyle,
  changeMark,
  crossedCards,
  describeChange,
  edgePaint,
  isChanged,
  isDrawn,
  isMassFold,
  raisedEdges,
  routeMark,
  type RouteObstacle,
} from '@githubnext/projections-renderer-kit'
import {useSelectControl, type RendererProps} from '@githubnext/projections-renderer-kit/react'
import type {FrameLink, SchemaFrame} from './frame.js'
import {linkHead, linkPath, linkRoute} from './link-geometry.js'
import {obstacleOpacity, linkWeight} from './constants.js'

/** The tables each link's route passes through, by link key (the kit's `crossedCards`): shown tables but its own two. */
export function linkCrossings(frame: Pick<SchemaFrame, 'tables' | 'links'>): Map<string, string[]> {
  const tables: RouteObstacle[] = frame.tables
    .filter(table => table.opacity > obstacleOpacity)
    .map(({change, box}) => ({id: change.id, x: box.x + box.width / 2, y: box.y + box.height / 2, width: box.width, height: box.height}))
  return new Map(
    frame.links.map(link => [link.key, link.points.length ? crossedCards(linkRoute(link), tables, [link.dependent, link.principal]) : []]),
  )
}

/** A link's stroke: the accent when it or an end is selected, else its change emphasis. */
function linkPaint(link: FrameLink, props: RendererProps) {
  const own = props.selectedId === link.relationship
  const selected =
    own ||
    (props.selectedId !== null && [link.dependent, link.principal, link.dependentColumn, link.principalColumn].includes(props.selectedId))
  const emphasis = props.emphasis(link)
  const paint = selected ? {stroke: 'var(--accent)', strokeWidth: 'var(--stroke-strong)'} : edgePaint(link, emphasis, linkWeight)
  return {selected, emphasis, paint}
}

/**
 * The links drawn again over the others (the kit's `raisedEdges`), so each is traced whole however many share its
 * route: those with a hovered or selected end, then the hovered or selected link. A link's end is its column when
 * that column is the hovered or selected item (`linkPaint` marks a selected column's links), else its table. A stack's
 * links to one row share a trunk (`LaneSharing`), where a hovered link drawn in its turn would lie under the ones drawn
 * after it.
 */
export function raisedLinks(links: readonly FrameLink[], props: Pick<RendererProps, 'hoveredId' | 'selectedId'>): FrameLink[] {
  const ringed = [props.hoveredId, props.selectedId]
  const end = (table: string, column: string | undefined) => (column !== undefined && ringed.includes(column) ? column : table)
  return raisedEdges(
    links,
    link => ({
      key: link.key,
      id: link.relationship,
      fromId: end(link.dependent, link.dependentColumn),
      toId: end(link.principal, link.principalColumn),
    }),
    ringed,
  )
}

/**
 * A link's line drawn again over the others (`raisedLinks`): artwork only, no target of its own, but its relationship's
 * element as the original is (`data-entity-id`), so the host's hover, selection and filter mark it as they mark the
 * original, and a filtered link recedes here too; and ringing with it (`data-projections-ring-with`), so keyboard focus,
 * which the SDK gives only ring pieces, colours it as it colours the arrowhead. Its own class (`database-raised-link`): it is a link's copy, not a link.
 */
export function RaisedLink({link, props}: {link: FrameLink; props: RendererProps}) {
  const {selected, emphasis, paint} = linkPaint(link, props)
  return (
    <g opacity={link.opacity} data-raised-link={link.key} {...(isMassFold(link.relationship) ? {} : {'data-entity-id': link.relationship})}>
      <path
        className={`database-raised-link${selected ? ' selected' : ''}`}
        data-projections-edge="line"
        d={linkPath(link)}
        style={paint}
        strokeDasharray={linkDash(link, emphasis)}
        data-projections-ring-with={link.relationship}
      />
    </g>
  )
}

/**
 * A link's dashes: a leaving link is dashed while emphasized, so its status doesn't rest on color alone, and a column's
 * enum type is dotted, so it never reads as a foreign key.
 */
function linkDash(link: FrameLink, emphasis: number): string | undefined {
  if (isDrawn(emphasis) && link.status === 'removed') return '5 4'
  return link.type === 'enum' ? '1.5 3' : undefined
}

/** A link's arrowhead, drawn in the layer over the tables. */
export function LinkHead({link, props}: {link: FrameLink; props: RendererProps}) {
  return (
    <path
      className="database-arrowhead"
      data-projections-edge="fill"
      d={linkHead(link).path}
      style={arrowHeadStyle(linkPaint(link, props).paint.stroke)}
      opacity={link.opacity}
      data-head-of-link={link.key}
      data-to={link.principal}
      data-projections-ring-with={link.relationship}
    />
  )
}

export function Link({
  link,
  props,
  name,
  focusable,
  diff,
  crosses,
}: {
  link: FrameLink
  props: RendererProps
  name: string
  focusable: boolean
  diff: boolean
  /** The tables its route passes through (the kit's `crossedCards`), for its route's marker. */
  crosses: readonly string[]
}) {
  const selectControl = useSelectControl()
  const own = props.selectedId === link.relationship
  const {selected, emphasis, paint} = linkPaint(link, props)
  const dash = linkDash(link, emphasis)
  const label = isDrawn(emphasis) && isChanged(link) ? `${name} (${describeChange(link)})` : name
  const d = linkPath(link)
  const select = () => props.onSelect(link.relationship)
  // A relationship drawn as several column links is one tab stop, on its first link.
  return (
    <g
      opacity={link.opacity}
      data-link-key={link.key}
      // A fold's link stands for relationships its card presents: drawn, and opening the fold, but no item of the host's.
      {...(isMassFold(link.relationship) ? {} : {'data-entity-id': link.relationship})}
      data-from={link.dependent}
      data-to={link.principal}
      data-sides={link.sides.join('/')}
      {...routeMark(crosses)}
      {...(diff ? changeMark(link.status) : {})}
    >
      <path
        className={`database-link${selected ? ' selected' : ''}`}
        data-projections-edge="line"
        d={d}
        style={paint}
        strokeDasharray={dash}
      />
      <path
        className="database-link-hit"
        d={d}
        role="button"
        tabIndex={focusable ? 0 : -1}
        aria-label={label}
        {...selectControl(own)}
        onClick={select}
        onKeyDown={event => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            select()
          }
        }}
      />
    </g>
  )
}
