// Categorical text in `nestedAccents`: a category's name on its own categorical fill isn't an accent.
import type {AccentFamily} from '../../types.js'
import {familyOf, type Paint} from './hues.js'
import {inside, round} from './shapes.js'
import {visible} from '../paint.js'

// The SDK's `categoryOfAttribute`, spelled out: the probe imports nothing from the SDK.
const categoryOfAttribute = 'data-projections-category-of'

/** A color that paints nothing: none, or fully transparent. */
const clear = (color: string) => color === 'none' || color === 'transparent' || /^rgba\([^)]*,\s*0\)$/u.test(color)

/**
 * Whether an element paints a surface something can lie on: visible, and filled (an SVG shape's fill, an HTML box's
 * background). A hollow outline, an unpainted group or a hidden shape doesn't.
 */
function paintsSurface(element: Element): boolean {
  if (!visible(element)) return false
  const style = getComputedStyle(element)
  if (element instanceof SVGElement) return element instanceof SVGGeometryElement && !clear(style.fill) && Number(style.fillOpacity) > 0
  return !clear(style.backgroundColor) || style.backgroundImage !== 'none'
}

/**
 * Whether categorical SVG text lies on its own entity's categorical fill: text marked `data-projections-category` (the
 * `<text>`, or the one holding a `<tspan>`), whose entity (the one it is drawn in, or the one `categoryOfAttribute`
 * names when it is drawn in another layer) has an element of that same category, not text, that paints a surface
 * (`paintsSurface`) whose shape holds it.
 * Matched by attributes and geometry, never by hue.
 */
function onOwnCategory(holder: Element, box: DOMRect): boolean {
  const key = holder.getAttribute('data-projections-category')
  const id = holder.closest('[data-entity-id]')?.getAttribute('data-entity-id') ?? holder.getAttribute(categoryOfAttribute)
  if (key === null || id === null) return false
  for (const entity of holder.ownerDocument.querySelectorAll(`[data-entity-id="${CSS.escape(id)}"]`)) {
    const fills = [entity, ...entity.querySelectorAll(`[data-projections-category="${CSS.escape(key)}"]`)].filter(
      fill => fill.getAttribute('data-projections-category') === key && !(fill instanceof SVGTextContentElement) && paintsSurface(fill),
    )
    if (fills.some(fill => inside(box, fill.getBoundingClientRect(), round(fill), false))) return true
  }
  return false
}

/**
 * Categorical text's paints: its color isn't an accent while it lies on its own entity's categorical fill
 * (`onOwnCategory`), where it is part of that category's mark. Anywhere else its color counts, as any text's does,
 * even though a categorical element's own fill otherwise doesn't (`paintsOf`). Its outline counts either way.
 */
export function categoricalTextPaints(
  element: SVGTextContentElement,
  style: CSSStyleDeclaration,
  hues: Map<AccentFamily, number>,
  paints: Paint[],
): Paint[] {
  const holder = element.closest('text[data-projections-category]')
  if (!holder) return paints
  // The `<text>` is where the words lie: a `<tspan>` inside it lies where it does.
  if (onOwnCategory(holder, holder.getBoundingClientRect())) return paints.filter(paint => paint.property !== 'fill')
  const family = element === holder && ownText(element) ? familyOf(style.fill, hues) : undefined
  return family && !paints.some(paint => paint.family === family && paint.property === 'fill')
    ? [...paints, {family, property: 'fill'}]
    : paints
}

/** The text an element shows itself, not through its children. */
function ownText(element: Element): string {
  let text = ''
  for (const node of element.childNodes) if (node.nodeType === Node.TEXT_NODE) text += node.textContent ?? ''
  return text.trim()
}
