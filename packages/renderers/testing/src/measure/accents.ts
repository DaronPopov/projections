// Change and accent colors drawn inside one another (probe call `accents`).
import type {AccentFamily, AccentPaint, MutedStatus, NestedAccent} from '../types.js'
import {describe, normalizeColors, visible, visuallyHidden} from './paint.js'
import {familyHues, familyOf, paintsOf, type Paint} from './accents/hues.js'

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

const round = (element: Element) => element instanceof SVGCircleElement || element instanceof SVGEllipseElement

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
 * Whether `inner` lies inside `outer`'s shape: its box, or for a circle or ellipse, the ellipse in its box (a round
 * `inner` by its own circle, so one packed against the edge still counts).
 */
function inside(inner: DOMRect, outer: DOMRect, outerRound: boolean, innerRound: boolean): boolean {
  // A horizontal or vertical line has a box of no height or width.
  if (!(inner.width > 0 || inner.height > 0)) return false
  if (outerRound && innerRound) {
    const distance = Math.hypot(
      inner.left + inner.width / 2 - (outer.left + outer.width / 2),
      inner.top + inner.height / 2 - (outer.top + outer.height / 2),
    )
    return distance + Math.max(inner.width, inner.height) / 2 <= Math.min(outer.width, outer.height) / 2 + 0.5
  }
  if (!outerRound) {
    return (
      inner.left >= outer.left - 0.5 &&
      inner.top >= outer.top - 0.5 &&
      inner.right <= outer.right + 0.5 &&
      inner.bottom <= outer.bottom + 0.5
    )
  }
  const [cx, cy, rx, ry] = [outer.left + outer.width / 2, outer.top + outer.height / 2, outer.width / 2 + 0.5, outer.height / 2 + 0.5]
  return [
    [inner.left, inner.top],
    [inner.right, inner.top],
    [inner.left, inner.bottom],
    [inner.right, inner.bottom],
  ].every(([x, y]) => ((x! - cx) / rx) ** 2 + ((y! - cy) / ry) ** 2 <= 1)
}

/**
 * Every change or accent color drawn inside another: an HTML element whose background, gradient, border or shadow,
 * its own or its `::before`'s or `::after`'s, is a change hue (added, removed, modified, moved) or the accent, with a
 * descendant painting one; or an SVG shape filled or outlined
 * in one, with an element painted over it, inside its shape, that paints one. Every hue a surface paints counts (a
 * gradient's stops each). A categorical part's fill or background (`data-projections-category`), focus and selection
 * rings (outlines) and host chrome aren't accents here.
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
      const paints = paintsOf(element, style, hues)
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

const statusFamilies: Partial<Record<string, AccentFamily>> = {added: 'added', removed: 'removed', modified: 'modified', renamed: 'moved'}

/**
 * The kit's status words and badges (`.pk-status-part`, `.badge.added` and the like) drawn without their change's hue:
 * an item holding changes draws its fill and edge neutral, but its status is not a container and is never muted.
 */
export function mutedStatuses(root: Element = document.body): MutedStatus[] {
  const hues = familyHues()
  const muted: MutedStatus[] = []
  for (const element of root.querySelectorAll('.pk-status-part[data-change-status], .badge:is(.added, .removed, .modified, .renamed)')) {
    const status =
      element.getAttribute('data-change-status') ?? Object.keys(statusFamilies).find(name => element.classList.contains(name)) ?? ''
    const family = statusFamilies[status]
    if (!family || !hues.has(family)) continue
    const style = getComputedStyle(element)
    if (!visible(element) || visuallyHidden(element, style)) continue
    const color = element instanceof SVGElement ? style.fill : style.color
    if (familyOf(color, hues) === family) continue
    const entity = entityOf(element)
    muted.push({element: describe(element), status, color: normalizeColors(color), ...(entity === undefined ? {} : {entity})})
  }
  return muted
}
