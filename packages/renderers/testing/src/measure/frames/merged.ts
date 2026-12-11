// Edged boxes drawn against the edge of the frame that holds them, so the two read as one thick line.
import type {CoveredFrame} from '../../types.js'
import {mergedEdgeLeast, mergedEdgeReach, overflowSlack} from '../../constants.js'
import {describe, px, visible} from '../paint.js'
import {bordered, drawsSide, inward, sides, type Side} from './sides.js'

/** Every side of a box. */
const allSides = ['top', 'right', 'bottom', 'left'] as const

/** Whether a box draws a border on every side, as a group or card does. */
const edgedAllRound = (style: CSSStyleDeclaration) => allSides.every(side => bordered(style, side))

/**
 * The sides of a frame a box inside it may not draw its own edge against: its edged sides, and its bottom too when it
 * is edged all round, as a group or card is. A box's top is its header's or its first row's to draw, and a box edged
 * only along its bottom is a rule (a tab bar's), which what sits on it may draw over.
 */
function guardedSides(style: CSSStyleDeclaration): Exclude<Side, 'top'>[] {
  const edged: Exclude<Side, 'top'>[] = sides.filter(side => bordered(style, side))
  return edgedAllRound(style) ? [...edged, 'bottom'] : edged
}

/**
 * How a box inside a frame draws its edge on a side: a border always, and a sharp inset shadow (a matrix's cell) unless
 * the box spans the frame's height (`spans`): a table's rows draw their lines with their cells' shadows as well as
 * their own borders, so a cell the row's height is the row's line, not an edge beside it.
 */
const drawsAgainst = (inner: CSSStyleDeclaration, side: Side, spans: boolean) => (spans ? bordered(inner, side) : drawsSide(inner, side))

/**
 * Edged boxes drawn against a frame's edge: a box with an edge (a border, or a sharp inset shadow) inside an edged
 * frame, its edge touching the frame's on the same side, so the two read as one thick line (a card grid set in no inset
 * from its group's edge, a matrix's cells against the group that holds it bare). The bottom counts in a frame edged all
 * round (`guardedSides`).
 */
export function mergedEdges(root: Element = document.body): CoveredFrame[] {
  const found: CoveredFrame[] = []
  for (const frame of root.querySelectorAll('*')) {
    if (frame instanceof SVGElement || !visible(frame)) continue
    const style = getComputedStyle(frame)
    const edged = guardedSides(style)
    if (!edged.length) continue
    const box = frame.getBoundingClientRect()
    for (const inner of frame.querySelectorAll('*')) {
      if (inner instanceof SVGElement || !visible(inner)) continue
      const at = inner.getBoundingClientRect()
      // A box beside the frame's side along it: one wholly above or below it (overflowing content) meets no edge.
      if (at.height < mergedEdgeLeast || at.width < mergedEdgeLeast || at.bottom <= box.top || at.top >= box.bottom) continue
      const innerStyle = getComputedStyle(inner)
      // From the inside of the frame's border: a box over the border (a change run drawing the frame's edge in its
      // hue) is the edge, not beside it.
      const gap = (edge: Side) => inward(at, box, edge) - px(style.getPropertyValue(`border-${edge}-width`))
      // A band across the frame (a fold, a row) runs edge to edge by design: only its sides meet the frame's.
      const band = sides.every(edge => gap(edge) < mergedEdgeReach)
      const spans = (['top', 'bottom'] as const).every(edge => gap(edge) < mergedEdgeReach)
      // A box beside the frame's bottom, across it: one wholly to one side (scrolled out of a scroll box) meets none.
      const across = at.right > box.left && at.left < box.right
      const side = edged.find(
        edge =>
          (edge !== 'bottom' || (!band && across)) &&
          drawsAgainst(innerStyle, edge, spans) &&
          gap(edge) > -overflowSlack &&
          gap(edge) < mergedEdgeReach,
      )
      if (!side) continue
      found.push({element: describe(frame), fill: describe(inner), side})
      break
    }
  }
  return found
}
