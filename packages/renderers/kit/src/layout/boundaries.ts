// Compound boundaries as routes see them: their outlines, headings and the cards inside them (see `ArrowBoundary`).
import type {ArrowBoundary} from '../edge-arrows/boundaries.js'
import {boundaryGutter, boundaryPadding} from '../edge-arrows/boundaries.js'
import {arrowHeadReach} from '../arrowhead.js'
import {routeRadius} from '../routes/s-bend.js'
import {trackSpacing} from '../routes/tracks.js'
import {nodeSpacing} from './placement.js'
import type {Point} from '../edge-arrows.js'
import {cardTextWidth, entityKindLine} from '../card-text.js'
import type {LayoutNode} from './model.js'

/** The row at a boundary's top that holds its heading (`GroupNode` sets the heading's baseline 28 below its top). */
export const headingRow = 52
/** Where a boundary's heading starts, in from its left, and its box's top and height below the boundary's top. */
const heading = {inset: 16, top: 15, height: 18}
/**
 * Room under a top-to-bottom boundary's heading row for a route that enters past the heading to turn into a card
 * below it: the heading is never crossed, so a route into a card under it crosses the outline beside the heading and
 * jogs under it, with two full turns (`routeRadius`) and its arrowhead's straight run (`arrowHeadReach`) before the
 * card.
 */
export const headingEntry = Math.ceil(2 * routeRadius + arrowHeadReach - (headingRow - 33 - boundaryGutter))

/** Most routes the room under a heading holds a track apart (see `elkBoundaryPadding`). */
const entryTracks = 4

/**
 * ELK's padding round a boundary's children: its heading row and `boundaryPadding`, and top to bottom the room under
 * the heading for the routes that come in from outside it (`entering`), a track apart, up to `entryTracks` of them.
 */
export function elkBoundaryPadding(direction: 'DOWN' | 'RIGHT', entering = 1): string {
  const tracks = Math.max(0, Math.min(entering, entryTracks) - 1)
  const top = headingRow + (direction === 'DOWN' ? headingEntry + tracks * trackSpacing : 0)
  return `[top=${top},left=${boundaryPadding},bottom=${boundaryPadding},right=${boundaryPadding}]`
}

/**
 * The room ELK keeps between the cards and boundaries outside any boundary, in a graph that has boundaries: ELK's
 * spacing (`nodeSpacing`) and a lane for routes past a boundary, a gutter off its outline and a full turn's room off
 * the card across it, so a route between them never runs along an outline or clips a card's corner as it turns.
 * Cards inside a boundary keep ELK's spacing.
 */
export const boundaryNodeSpacing = nodeSpacing + 2 * boundaryGutter + routeRadius

/** An empty boundary's height: its heading row and its footer. */
export const emptyBoundaryHeight = headingRow + boundaryPadding

/**
 * A boundary's heading width when its node gives none (`LayoutNode.heading`): its kind's word and its ID, as a graph
 * canvas would set them, with room for an icon.
 */
export function headingWidth(node: LayoutNode): number {
  const kind = entityKindLine(node.kind)
  return Math.ceil(24 + cardTextWidth(`${kind.text}: `, kind.identifier ? 'mono' : 'prose') + cardTextWidth(node.id, 'mono'))
}

/** A laid-out boundary as routes see it: its outline and heading, and every card inside it, however deep. */
export interface LayoutBoundary extends ArrowBoundary {
  id: string
  members: ReadonlySet<string>
}

/**
 * The laid-out boundaries (`groups`, with their direct members) as routes see them, from their centres and sizes and
 * their headings' widths (`headings`), kept inside them.
 */
export function layoutBoundaries(
  groups: ReadonlyMap<string, readonly string[]>,
  points: ReadonlyMap<string, Point>,
  sizes: ReadonlyMap<string, {width: number; height: number}>,
  headings: ReadonlyMap<string, number | undefined>,
): LayoutBoundary[] {
  const members = (id: string, seen = new Set<string>()): string[] =>
    (groups.get(id) ?? []).flatMap(child => (seen.has(child) ? [] : (seen.add(child), [child, ...members(child, seen)])))
  return [...groups.keys()].flatMap(id => {
    const point = points.get(id),
      size = sizes.get(id)
    if (!point || !size) return []
    const x = point.x - size.width / 2,
      y = point.y - size.height / 2
    const room = size.width - 2 * heading.inset
    const width = Math.min(room, headings.get(id) ?? room)
    return [
      {
        id,
        x,
        y,
        width: size.width,
        height: size.height,
        heading: {x: x + heading.inset, y: y + heading.top, width: Math.max(0, width), height: heading.height},
        members: new Set(members(id)),
      },
    ]
  })
}
