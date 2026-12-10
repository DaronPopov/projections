// What lies beneath a paint, for the stacked-hue probe (`accents`): painted backgrounds and filled SVG shapes, and
// whether one shape holds another.
import type {AccentFamily} from '../../types.js'
import {insideSlack, paintedAlpha} from '../../constants.js'
import {colorsIn, familyOf, isPainted} from './hues.js'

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
    return distance + Math.max(inner.width, inner.height) / 2 <= Math.min(outer.width, outer.height) / 2 + insideSlack
  }
  if (!outerRound) {
    return (
      inner.left >= outer.left - insideSlack &&
      inner.top >= outer.top - insideSlack &&
      inner.right <= outer.right + insideSlack &&
      inner.bottom <= outer.bottom + insideSlack
    )
  }
  const [cx, cy, rx, ry] = [
    outer.left + outer.width / 2,
    outer.top + outer.height / 2,
    outer.width / 2 + insideSlack,
    outer.height / 2 + insideSlack,
  ]
  const corners: [number, number][] = [
    [inner.left, inner.top],
    [inner.right, inner.top],
    [inner.left, inner.bottom],
    [inner.right, inner.bottom],
  ]
  return corners.every(([x, y]) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1)
}

/** The background an HTML style paints, if any: its families (none for a neutral one), or undefined when it paints none. */
export function backgroundOf(style: CSSStyleDeclaration, categorical: boolean, hues: Map<AccentFamily, number>) {
  const colors = [
    ...(isPainted(style.backgroundColor) ? [style.backgroundColor] : []),
    ...(style.backgroundImage === 'none' ? [] : colorsIn(style.backgroundImage).filter(isPainted)),
  ]
  if (!colors.length && style.backgroundImage === 'none') return undefined
  const families = categorical ? [] : colors.map(color => familyOf(color, hues)).filter(family => family !== undefined)
  return {families: [...new Set(families)], property: isPainted(style.backgroundColor) ? 'background-color' : 'background-image'}
}

/** Whether an SVG element fills a shape: a geometry element whose fill paints. */
export function svgFill(element: Element, style: CSSStyleDeclaration): boolean {
  if (!(element instanceof SVGGeometryElement) || element instanceof SVGLineElement || element instanceof SVGPolylineElement) return false
  return style.fill !== 'none' && isPainted(style.fill) && Number(style.fillOpacity) > paintedAlpha
}
