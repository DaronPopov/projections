// The shapes `nestedAccents` compares: what lies inside what.
import {insideTolerance} from '../../constants.js'

/** Whether an element draws a circle or an ellipse, whose shape is the ellipse in its box. */
export const round = (element: Element) => element instanceof SVGCircleElement || element instanceof SVGEllipseElement

/**
 * Whether `inner` lies inside `outer`'s shape: its box, or for a circle or ellipse, the ellipse in its box (a round
 * `inner` by its own circle, so one packed against the edge still counts).
 */
export function inside(inner: DOMRect, outer: DOMRect, outerRound: boolean, innerRound: boolean): boolean {
  // A horizontal or vertical line has a box of no height or width.
  if (!(inner.width > 0 || inner.height > 0)) return false
  if (outerRound && innerRound) {
    const distance = Math.hypot(
      inner.left + inner.width / 2 - (outer.left + outer.width / 2),
      inner.top + inner.height / 2 - (outer.top + outer.height / 2),
    )
    return distance + Math.max(inner.width, inner.height) / 2 <= Math.min(outer.width, outer.height) / 2 + insideTolerance
  }
  if (!outerRound) {
    return (
      inner.left >= outer.left - insideTolerance &&
      inner.top >= outer.top - insideTolerance &&
      inner.right <= outer.right + insideTolerance &&
      inner.bottom <= outer.bottom + insideTolerance
    )
  }
  const [cx, cy, rx, ry] = [
    outer.left + outer.width / 2,
    outer.top + outer.height / 2,
    outer.width / 2 + insideTolerance,
    outer.height / 2 + insideTolerance,
  ]
  const corners: [number, number][] = [
    [inner.left, inner.top],
    [inner.right, inner.top],
    [inner.left, inner.bottom],
    [inner.right, inner.bottom],
  ]
  return corners.every(([x, y]) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1)
}
