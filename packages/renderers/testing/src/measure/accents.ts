// Change and accent colors drawn directly on one another (probe call `accents`).
import type {AccentFamily, AccentPaint, NestedAccent} from '../types.js'
import {describe, visible, visuallyHidden} from './paint.js'
import {paintedAlpha} from '../constants.js'
import {familyHues, familyOf, paintsOf, type Paint} from './accents/hues.js'
import {backgroundOf, inside, round, svgFill} from './accents/surfaces.js'

interface Painted {
  element: Element
  order: number
  /** Every hued paint, including text and lines. */
  paints: Paint[]
  box: DOMRect
}

/**
 * A painted background: an HTML element's background color or gradient (its own or its `::before`'s or `::after`'s), or
 * an SVG shape's fill. Its families are the change or accent hues it paints; none is a neutral surface (a categorical
 * part's fill is one too: the category palette isn't a change hue).
 */
interface Surface {
  element: Element
  pseudo?: '::before' | '::after'
  order: number
  families: AccentFamily[]
  property: string
  box: DOMRect
}

const entityOf = (element: Element) => element.closest('[data-entity-id]')?.getAttribute('data-entity-id') ?? undefined

function paintOf(element: Element, family: AccentFamily, property: string, pseudo?: string): AccentPaint {
  const entity = entityOf(element)
  return {element: `${describe(element)}${pseudo ?? ''}`, family, property, ...(entity === undefined ? {} : {entity})}
}

/** Paints that sit on the element's own background (its text, an SVG text's fill), not under it. */
const onOwnBackground = (paint: Paint) => paint.property === 'color'

/**
 * Every change or accent color drawn directly on a painted background of a hue: for each element painting a change hue
 * (added, removed, modified, moved) or the accent, in its background, border, shadow, text, fill or line, the nearest
 * painted background beneath it, when that background is hued. Beneath an HTML element is its nearest ancestor (or, for
 * its text, itself) that paints a background, its `::before`'s or `::after`'s included; beneath an SVG element is the
 * last filled shape drawn before it whose shape holds it, else the HTML beneath its drawing. A neutral background in
 * between ends the search, so a hue may be drawn round a neutral surface that holds other hues: an edge, a border or an
 * outline is never a background. Every hue a background paints counts (a gradient's stops each). A categorical part's
 * fill or background (`data-projections-category`) is a neutral background here; focus and selection rings (outlines)
 * and host chrome aren't paints.
 */
export function nestedAccents(root: Element = document.body): NestedAccent[] {
  const hues = familyHues()
  const painted: Painted[] = []
  const backgrounds = new Map<Element, Surface[]>()
  const fills: Surface[] = []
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
      const at = order++
      const box = element.getBoundingClientRect()
      const categorical = element.hasAttribute('data-projections-category')
      const paints = paintsOf(element, style, hues)
      if (element instanceof SVGElement) {
        if (svgFill(element, style)) {
          const family = categorical ? undefined : familyOf(style.fill, hues)
          fills.push({element, order: at, families: family ? [family] : [], property: 'fill', box})
        }
      } else {
        const own: Surface[] = []
        const background = backgroundOf(style, categorical, hues)
        if (background) own.push({element, order: at, box, ...background})
        // What it draws in its `::before` and `::after`: a stripe, a tint, a marker; their text and edges are its paints.
        for (const pseudo of ['::before', '::after'] as const) {
          const pseudoStyle = getComputedStyle(element, pseudo)
          if (pseudoStyle.content === 'none' || pseudoStyle.content === 'normal' || pseudoStyle.display === 'none') continue
          if (pseudoStyle.visibility === 'hidden' || Number(pseudoStyle.opacity) <= paintedAlpha) continue
          const drawn = backgroundOf(pseudoStyle, categorical, hues)
          if (drawn) own.push({element, pseudo, order: at, box, ...drawn})
          for (const paint of paintsOf(element, pseudoStyle, hues, true)) {
            if (!paint.property.startsWith('background')) paints.push(paint)
          }
        }
        if (own.length) backgrounds.set(element, own)
      }
      if (paints.length) painted.push({element, order: at, paints, box})
    }
    for (const child of element.children) walk(child)
  }
  for (const child of root.children) walk(child)

  /** The nearest painted HTML background at or above `start`: its hued layers, or none when it is neutral. */
  const htmlBeneath = (start: Element | null): Surface[] => {
    for (let element = start; element && element !== root.parentElement; element = element.parentElement) {
      const own = backgrounds.get(element)
      if (own !== undefined && own.length > 0) return own.filter(layer => layer.families.length > 0)
    }
    return []
  }
  /** What lies beneath an SVG element: the last fill drawn before it that holds it, else the HTML under its drawing. */
  const svgBeneath = (item: Painted): Surface[] => {
    const svg = item.element instanceof SVGElement ? item.element.ownerSVGElement : null
    const under = fills.findLast(
      fill =>
        fill.order < item.order &&
        fill.element !== item.element &&
        svg?.contains(fill.element) &&
        inside(item.box, fill.box, round(fill.element), round(item.element)),
    )
    if (under) return under.families.length ? [under] : []
    let outermost: Element | null = svg
    while (outermost?.parentElement?.closest('svg')) outermost = outermost.parentElement.closest('svg')
    return htmlBeneath(outermost?.parentElement ?? null)
  }

  const stacked: NestedAccent[] = []
  for (const item of painted) {
    const svg = item.element instanceof SVGElement
    for (const paint of item.paints) {
      const beneath = svg ? svgBeneath(item) : htmlBeneath(onOwnBackground(paint) ? item.element : item.element.parentElement)
      for (const surface of beneath) {
        // An element's text on its own background is one paint when they share a hue (a pill's word on its tint).
        if (surface.element === item.element && !onOwnBackground(paint)) continue
        for (const family of surface.families) {
          stacked.push({
            outer: paintOf(surface.element, family, surface.property, surface.pseudo),
            inner: paintOf(item.element, paint.family, paint.property),
          })
        }
      }
    }
  }
  return stacked
}
