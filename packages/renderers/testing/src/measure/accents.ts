// Change and accent colors drawn inside one another (probe call `accents`).
import type {AccentPaint, NestedAccent} from '../types.js'
import {describe, visible, visuallyHidden} from './paint.js'
import {familyHues, paintsOf, type Paint} from './accents/hues.js'
import {categoricalTextPaints} from './accents/categorical.js'
import {inside, round} from './accents/shapes.js'

interface Painted {
  element: Element
  /** Its `::before` or `::after`, drawn in its box. */
  pseudo?: '::before' | '::after'
  order: number
  /**
   * What encloses what is drawn on it, one paint per family: an HTML background, gradient or border, an SVG shape's fill
   * or outline. A gradient from added to removed is both.
   */
  surfaces: Paint[]
  /** Every hued paint, including text and lines. */
  paints: Paint[]
  box: DOMRect
}

/** Whether an SVG element encloses what it paints: a filled shape, or a closed outline. */
function svgSurface(element: Element, style: CSSStyleDeclaration): boolean {
  if (!(element instanceof SVGGeometryElement) || element instanceof SVGLineElement || element instanceof SVGPolylineElement) return false
  // A path encloses when it is filled, or closed (an outline drawn round something).
  if (element instanceof SVGPathElement) {
    return (
      (style.fill !== 'none' && !/^(?:rgba?\(.*,\s*0\)|transparent)$/u.test(style.fill)) || /z\s*$/iu.test(element.getAttribute('d') ?? '')
    )
  }
  return true
}

/** The first surface paint of each family. */
const surfacesOf = (paints: Paint[]) => paints.filter((paint, index) => paints.findIndex(other => other.family === paint.family) === index)

const entityOf = (element: Element) => element.closest('[data-entity-id]')?.getAttribute('data-entity-id') ?? undefined

function paintOf(painted: Painted, paint: Paint): AccentPaint {
  const entity = entityOf(painted.element)
  return {
    element: `${describe(painted.element)}${painted.pseudo ?? ''}`,
    family: paint.family,
    property: paint.property,
    ...(entity === undefined ? {} : {entity}),
  }
}

/**
 * Every change or accent color drawn inside another: an HTML element whose background, gradient, border or shadow,
 * its own or its `::before`'s or `::after`'s, is a change hue (added, removed, modified, moved) or the accent, with a
 * descendant painting one; or an SVG shape filled or outlined
 * in one, with an element painted over it, inside its shape, that paints one. Every hue a surface paints counts (a
 * gradient's stops each). A categorical part's fill or background (`data-projections-category`), focus and selection
 * rings (outlines) and host chrome aren't accents here; nor is categorical text on its own entity's categorical fill
 * (`categoricalTextPaints`).
 */
export function nestedAccents(root: Element = document.body): NestedAccent[] {
  const hues = familyHues()
  const painted: Painted[] = []
  let order = 0
  const walk = (element: Element) => {
    if (
      element.hasAttribute('data-projections-host-overlay') ||
      ['SCRIPT', 'STYLE', 'TEMPLATE', 'HEAD', 'defs', 'DEFS', 'title', 'desc', 'mask', 'clipPath', 'marker', 'pattern'].includes(
        element.tagName,
      )
    ) {
      return
    }
    const style = getComputedStyle(element)
    if (style.display === 'none') return
    if (visible(element) && !visuallyHidden(element, style)) {
      const own = paintsOf(element, style, hues)
      const paints = element instanceof SVGTextContentElement ? categoricalTextPaints(element, style, hues, own) : own
      if (paints.length) {
        const svg = element instanceof SVGElement
        const surfaces = surfacesOf(
          paints.filter(paint =>
            svg ? svgSurface(element, style) && (paint.property === 'fill' || paint.property === 'stroke') : paint.property !== 'color',
          ),
        )
        painted.push({element, order: order++, surfaces, paints, box: element.getBoundingClientRect()})
      }
      // What an HTML element draws in its `::before` and `::after`: an overlaid edge, a stripe, a marker.
      if (!(element instanceof SVGElement)) {
        for (const pseudo of ['::before', '::after'] as const) {
          const pseudoStyle = getComputedStyle(element, pseudo)
          if (pseudoStyle.content === 'none' || pseudoStyle.content === 'normal' || pseudoStyle.display === 'none') continue
          if (pseudoStyle.visibility === 'hidden' || Number(pseudoStyle.opacity) <= 0.01) continue
          const pseudoPaints = paintsOf(element, pseudoStyle, hues, true)
          if (pseudoPaints.length) {
            const surfaces = surfacesOf(pseudoPaints.filter(paint => paint.property !== 'color'))
            painted.push({element, pseudo, order: order++, surfaces, paints: pseudoPaints, box: element.getBoundingClientRect()})
          }
        }
      }
    }
    for (const child of element.children) walk(child)
  }
  for (const child of root.children) walk(child)
  const nested: NestedAccent[] = []
  for (const outer of painted) {
    if (!outer.surfaces.length) continue
    const svgRoot = outer.element instanceof SVGElement ? outer.element.ownerSVGElement : null
    for (const inner of painted) {
      // An element and what it draws in its own pseudo-elements are one paint: its edge drawn twice isn't nested.
      if (inner === outer || inner.element === outer.element) continue
      const contained = svgRoot
        ? inner.order > outer.order &&
          svgRoot.contains(inner.element) &&
          inside(inner.box, outer.box, round(outer.element), round(inner.element))
        : outer.element.contains(inner.element)
      if (!contained) continue
      for (const surface of outer.surfaces) {
        for (const paint of inner.paints) nested.push({outer: paintOf(outer, surface), inner: paintOf(inner, paint)})
      }
    }
  }
  return nested
}
