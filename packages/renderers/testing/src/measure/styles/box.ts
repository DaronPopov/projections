// An HTML element's box as the spacing check sees it: border widths, spacing and corner radii.
import {px} from '../paint.js'
import type {HardEdges} from './edges.js'

const sides = ['top', 'right', 'bottom', 'left'] as const
const corners = ['top-left', 'top-right', 'bottom-right', 'bottom-left'] as const

/** The widths of the borders an element draws, by side. */
export function borderWidths(style: CSSStyleDeclaration): Record<string, number> {
  const borders: Record<string, number> = {}
  for (const side of sides) {
    const width = px(style.getPropertyValue(`border-${side}-width`))
    if (width > 0 && !['none', 'hidden'].includes(style.getPropertyValue(`border-${side}-style`))) borders[side] = width
  }
  return borders
}

/**
 * The least a label (the kit's `pk-label`) may be: its line height rounded up and its inset either side, its
 * `min-height`. An engine that rounds the label up to whole pixels with `calc-size()` reports that expression, the
 * floor resolved as its last length (`calc-size(min-content, max(round(up, size, 1px), 22px))`).
 */
export function labelFloor(style: CSSStyleDeclaration): number {
  const least = style.minHeight
  const floor = least.startsWith('calc-size(') ? /([\d.]+)px\)\)$/u.exec(least) : null
  return floor ? Number(floor[1]) : px(least)
}

/** Its block padding alone: top and bottom. */
const blockPadding = (spacing: Record<string, number>): Record<string, number> =>
  Object.fromEntries(['padding-top', 'padding-bottom'].flatMap(side => (spacing[side] === undefined ? [] : [[side, spacing[side]]])))

/**
 * Padding, margins and flex or grid gaps, in px; auto and percentage values are layout, not spacing, and left out. So
 * is spacing with text on one side (`edges.ts`): all of an element's that holds text and no hard edge, but a trimmed
 * label's inset, which sizes the box around it, and a container's gaps when no two of its items draw hard edges.
 */
export function spacingOf(element: Element, style: CSSStyleDeclaration, box: DOMRect, edges: HardEdges): Record<string, number> {
  const spacing: Record<string, number> = {}
  // Auto margins and percentages are layout, not spacing: computed values (CSS Typed OM) keep them as written,
  // where getComputedStyle reports the used length.
  const computed = // Firefox has no CSS Typed OM.
    (element as {computedStyleMap?: () => {get: (property: string) => {toString: () => string} | undefined}}).computedStyleMap?.()
  const layout = (property: string) => {
    const value = computed?.get(property)?.toString() ?? ''
    return value === 'auto' || value.endsWith('%')
  }
  for (const side of sides) if (!layout(`padding-${side}`)) spacing[`padding-${side}`] = px(style.getPropertyValue(`padding-${side}`))
  // A label trimmed to its capitals (the kit's `pk-label`) is at least its line height and its inset either side, and
  // padded to centre its text in that: the padding is the font's, and only the inset is spacing.
  const lineHeight = px(style.lineHeight)
  const least = labelFloor(style)
  const trimmed = style.getPropertyValue('text-box-trim') === 'trim-both' && lineHeight > 0 && least >= lineHeight - 1 / 64
  if (trimmed) {
    // Its line box is rounded up to a whole pixel.
    const inset = Math.round(((least - Math.ceil(lineHeight - 1 / 64)) / 2) * 64) / 64
    for (const side of ['top', 'bottom'] as const) if (spacing[`padding-${side}`] !== undefined) spacing[`padding-${side}`] = inset
  }
  // Text has no hard edge: only a trimmed label's inset, which makes the pill or band around it whole, is held.
  if (edges.besideText(element)) return trimmed ? blockPadding(spacing) : {}
  const margins = sides.map(side => px(style.getPropertyValue(`margin-${side}`)))
  const [, right, , left] = margins
  // Without Typed OM, equal side margins on a narrower block are taken as auto centring.
  const centred =
    !computed &&
    left! > 0 &&
    Math.abs(left! - right!) < 1 &&
    element.parentElement !== null &&
    box.width < element.parentElement.getBoundingClientRect().width
  sides.forEach((side, at) => {
    if (layout(`margin-${side}`) || (centred && (side === 'left' || side === 'right'))) return
    spacing[`margin-${side}`] = margins[at]!
  })
  if (/flex|grid/u.test(style.display) && edges.gapsBetween(element)) {
    for (const property of ['row-gap', 'column-gap']) {
      const value = style.getPropertyValue(property)
      if (value.endsWith('px')) spacing[property] = px(value)
    }
  }
  return spacing
}

/** Corner radii in px, or `pill` when fully rounded (a percentage, or at least half the shorter side). */
export function radiiOf(style: CSSStyleDeclaration, box: DOMRect): Record<string, number | 'pill'> {
  const radii: Record<string, number | 'pill'> = {}
  for (const corner of corners) {
    const value = style.getPropertyValue(`border-${corner}-radius`)
    if (!value || value === '0px') continue
    if (value.includes('%')) {
      radii[corner] = 'pill'
      continue
    }
    const radius = px(value)
    radii[corner] = radius >= Math.min(box.width, box.height) / 2 - 0.5 ? 'pill' : radius
  }
  return radii
}
