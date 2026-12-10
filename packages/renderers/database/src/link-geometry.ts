import {
  arrowHead,
  arrowHeadReach,
  joinSplines,
  lineSpline,
  orthogonalSpline,
  sBend,
  splinePath,
  type Point,
  type Spline,
} from '@githubnext/projections-renderer-kit'
import type {FrameLink} from './frame.js'

/**
 * The kit's arrowhead where a link reaches its principal column: links enter
 * a table's side horizontally, moving right into a left side and left into a
 * right side. Its painted tip stops `outset` outside the side, on the outer
 * edge of the table's border, touching it without covering it: none for the
 * view's tables, whose edges (their borders, restyled by rings) are inside them.
 */
export function linkHead(link: FrameLink, outset = 0) {
  const direction = {x: link.sides[1] === 'left' ? 1 : -1, y: 0}
  const end = link.points.at(-1)!
  return arrowHead({x: end.x - direction.x * outset, y: end.y}, direction)
}

/**
 * A link's route as the kit draws every relationship: between ranks, one S
 * (stubs perpendicular to the tables' sides, quarter-circle turns and a
 * vertical run, see `sBend`) per gap, straight through a rank it crosses; in a
 * gutter lane or a loop back to its own table, quarter-circle corners. Either
 * way its turns take the kit's one radius (`orthogonalSpline`) and it ends
 * with a straight lead-in along the arrowhead's axis.
 */
export function linkRoute(link: FrameLink): Spline {
  const points = link.points
  if (link.shape === 'orthogonal') {
    // Leaves its side, runs along a lane and comes back: drawn as every route is, then the lead-in into its side.
    const end = points.at(-1)!
    const lead = {x: end.x - (link.sides[1] === 'left' ? 1 : -1) * arrowHeadReach, y: end.y}
    return joinSplines(orthogonalSpline([...points.slice(0, -1), lead]), lineSpline(lead, end))
  }
  const axis = {x: link.sides[0] === 'left' ? -1 : 1, y: 0}
  let route: Spline = [points[0]!]
  for (let index = 0; index + 1 < points.length; index += 2) {
    const from = points[index]!,
      to = points[index + 1]!
    const last = index + 2 === points.length
    if (index > 0) route = joinSplines(route, lineSpline(route.at(-1)!, from))
    route = joinSplines(
      route,
      sBend(from, to, axis, {lead: last, track: link.tracks[index / 2] ?? 0, joined: index > 0}) ?? squareStep(from, to, last),
    )
  }
  return route
}

/** A link's shaft: its route, cut at the middle of its arrowhead's base, after the straight lead-in. */
export function linkPath(link: FrameLink, outset = 0): string {
  if (!link.points.length) return ''
  const route = linkRoute(link)
  const head = linkHead(link, outset)
  return splinePath(joinSplines(route.slice(0, -3), lineSpline(route.at(-4)!, head.base)))
}

/**
 * A gap too short along the axis for an S's turns (see `sTurn`): its jog halfway across the gap, its turns as round as
 * the gap allows (a brief S for a small jog), never a diagonal line.
 */
function squareStep(from: Point, to: Point, lead: boolean): Spline {
  const middle = (from.x + to.x) / 2
  return orthogonalSpline([from, {x: middle, y: from.y}, {x: middle, y: to.y}, to], {lead: lead ? arrowHeadReach : 0})
}
