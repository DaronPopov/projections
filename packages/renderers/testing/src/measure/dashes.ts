// Dashed strokes and borders on anything not marked removed (probe call `dashes`).
import {ringFocusAttribute} from '@githubnext/projections-renderer-sdk/rings'
import type {UnremovedDash} from '../types.js'
import {familyHues, familyOf} from './accents/hues.js'
import {colorAlpha, describe, effectiveOpacity, px, visible} from './paint.js'

/** The longest dash that still reads as a dot, in CSS px: a dotted line may mean anything. */
const dotted = 2
const sides = ['top', 'right', 'bottom', 'left'] as const

/** Whether an element is marked removed: it, or something around it, says so (`data-change`, a `removed` class). */
const markedRemoved = (element: Element) => !!element.closest('[data-change="removed"], .removed')

/** What a percentage of an SVG length is of: its viewport's diagonal over √2 (a percentage dash is of that). */
function percentBase(element: SVGElement): number {
  const svg = element.ownerSVGElement
  if (!svg) return 0
  const view = svg.viewBox.baseVal
  // Without a viewBox, its user units are its layout size's px, before any transform.
  const {width, height} = view.width > 0 && view.height > 0 ? view : {width: svg.clientWidth, height: svg.clientHeight}
  return Math.hypot(width, height) / Math.SQRT2
}

/**
 * How many CSS px one unit of an SVG shape's dash pattern is drawn as, at most: the most its transform stretches any
 * direction (1 for a non-scaling stroke), times its length over a declared `pathLength`.
 */
function strokeScale(element: SVGGeometryElement, style: CSSStyleDeclaration): number {
  const declared = element.hasAttribute('pathLength') ? element.pathLength.baseVal : 0
  const calibration = declared > 0 ? element.getTotalLength() / declared : 1
  if (style.getPropertyValue('vector-effect') === 'non-scaling-stroke') return calibration
  const matrix = element.getScreenCTM()
  if (!matrix) return calibration
  // The largest singular value of the transform's linear part.
  const {a, b, c, d} = matrix
  const sum = a * a + b * b + c * c + d * d
  const det = a * d - b * c
  return calibration * Math.sqrt((sum + Math.sqrt(Math.max(0, sum * sum - 4 * det * det))) / 2)
}

/** The longest dash of an SVG stroke's pattern, in its own units, or 0 when it is solid. */
function longestDash(pattern: string, element: SVGElement): number {
  if (!pattern || pattern === 'none') return 0
  const values = pattern
    .split(/[\s,]+/u)
    .filter(Boolean)
    .map(value => (value.endsWith('%') ? (Number.parseFloat(value) / 100) * percentBase(element) : px(value)))
  // An odd list repeats, so its dashes are every other value of it doubled.
  const doubled = values.length % 2 ? [...values, ...values] : values
  return Math.max(0, ...doubled.filter((_, index) => index % 2 === 0))
}

/** The dashed borders and outline a box (or its pseudo-element) draws, each with its dash (about three widths). */
function dashedEdges(style: CSSStyleDeclaration): {property: string; dash: number; color: string}[] {
  const edges = sides
    .map(side => ({
      property: `border-${side}`,
      style: style.getPropertyValue(`border-${side}-style`),
      width: px(style.getPropertyValue(`border-${side}-width`)),
      color: style.getPropertyValue(`border-${side}-color`),
    }))
    .concat({property: 'outline', style: style.outlineStyle, width: px(style.outlineWidth), color: style.outlineColor})
  return edges
    .filter(edge => edge.style === 'dashed' && edge.width > 0 && colorAlpha(edge.color) > 0.01)
    .map(edge => ({property: edge.property, dash: 3 * edge.width, color: edge.color}))
}

/**
 * Every dashed line or edge drawn on something not marked removed: an SVG stroke whose dashes are longer than 2px, or a
 * dashed border or outline (of an element or its `::before` or `::after`). Dashes mean removed; dots (dashes of 2px or
 * less) may mean anything. A line is marked removed when it, or something around it, carries `data-change="removed"` or
 * a `removed` class, or when it is drawn in the removed hue. Focus rings are exempt: a `:focus-visible` element's, and the
 * SDK's on the edges of the unit with keyboard focus.
 */
export function unremovedDashes(root: Element = document.body): UnremovedDash[] {
  const hues = familyHues()
  const found: UnremovedDash[] = []
  const removedHue = (color: string) => familyOf(color, hues) === 'removed'
  // The unit with keyboard focus: the SDK rings it on its edge shapes, which aren't focused themselves.
  const active = root.ownerDocument.activeElement
  const focused = active?.matches(':focus-visible') ? (active.closest('[data-projections-unit]') ?? active) : undefined
  const focusRing = (element: Element) =>
    element.matches(':focus-visible') ||
    element.hasAttribute(ringFocusAttribute) ||
    (!!focused && element.hasAttribute('data-projections-edge') && focused.contains(element))
  for (const element of root.querySelectorAll('*')) {
    if (markedRemoved(element) || focusRing(element)) continue
    const opacity = effectiveOpacity(element)
    if (opacity <= 0.01) continue
    const style = getComputedStyle(element)
    if (element instanceof SVGGeometryElement) {
      if (!visible(element)) continue
      // Drawn length: a dot drawn larger is a dash.
      const dash = longestDash(style.strokeDasharray, element) * strokeScale(element, style)
      if (
        dash > dotted &&
        style.stroke !== 'none' &&
        px(style.strokeWidth) > 0 &&
        Number(style.strokeOpacity) > 0.01 &&
        colorAlpha(style.stroke) > 0.01 &&
        !removedHue(style.stroke)
      ) {
        found.push({element: describe(element), property: 'stroke', dash: Math.round(dash * 100) / 100})
      }
      continue
    }
    if (!(element instanceof HTMLElement) || !element.checkVisibility()) continue
    // A box with no size draws no edges of its own, but its pseudo-elements may.
    const box = element.getBoundingClientRect()
    const sized = box.width > 0 || box.height > 0
    for (const pseudo of ['', '::before', '::after'] as const) {
      const own = pseudo ? getComputedStyle(element, pseudo) : style
      if (!pseudo && !sized) continue
      if (pseudo && (own.content === 'none' || own.content === 'normal' || own.display === 'none')) continue
      if (own.visibility === 'hidden' || (pseudo && opacity * Number(own.opacity) <= 0.01)) continue
      for (const edge of dashedEdges(own)) {
        if (removedHue(edge.color)) continue
        found.push({element: `${describe(element)}${pseudo}`, property: edge.property, dash: Math.round(edge.dash * 100) / 100})
      }
    }
  }
  return found
}
