// What an element paints, and whether it is visible.
import {pseudoPaints} from './pseudo.js'
import {appendCanonically, scaledValue, type ScaledMark, type Sink} from './ordered.js'
import {effectiveOpacity, type OpacityCache} from './opacity.js'

export {effectiveOpacity, type OpacityCache} from './opacity.js'

// checks/comparison/support.ts names these, in this order, when a paint differs; keep the two lists together.
const paintProperties = [
  'color',
  'background-color',
  'background-image',
  'border-top-color',
  'border-right-color',
  'border-bottom-color',
  'border-left-color',
  'outline-style',
  'outline-color',
  'outline-width',
  'box-shadow',
  'fill',
  'stroke',
  'stroke-width',
  'stroke-dasharray',
  'filter',
  'text-decoration',
  'font-weight',
]

let canvas: CanvasRenderingContext2D | null | undefined
/** A size to the half pixel, as samples record boxes. */
const round = (value: number) => Math.round(value * 2) / 2

/** A 2D canvas context for reading colors and text, made once. */
export function canvasContext(): CanvasRenderingContext2D | null {
  canvas ??= document.createElement('canvas').getContext('2d')
  return canvas
}

/** Each value `normalizeColors` has spelled: a pure function of the text, read thousands of times by every check. */
const normalized = new Map<string, string>()

/** One spelling per color, so `color(srgb …)` from `color-mix()` and `rgb(…)` of the same color compare equal. */
export function normalizeColors(value: string): string {
  if (!value.includes('(')) return value
  const known = normalized.get(value)
  if (known !== undefined) return known
  const context = canvasContext()
  if (!context) return value
  const spelled = value.replaceAll(/\b(?:rgba?|hsla?|color|oklab|oklch|lab|lch)\([^()]*\)/gu, color => {
    // Canvas keeps `color(srgb …)` as written; spell it as rgba first.
    const srgb = /^color\(srgb\s+([\d.e-]+)\s+([\d.e-]+)\s+([\d.e-]+)(?:\s*\/\s*([\d.e-]+))?\)$/u.exec(color)
    const input = srgb
      ? `rgba(${[srgb[1], srgb[2], srgb[3]].map(channel => Math.round(Number(channel) * 255)).join(', ')}, ${srgb[4] ?? 1})`
      : color
    context.fillStyle = '#000'
    context.fillStyle = input
    // Alpha to two decimals: 0.7 and 0.701961 (179/255) are one color.
    return context.fillStyle.replace(
      /rgba\(([^)]*), ([\d.]+)\)/u,
      (_, rgb: string, alpha: string) => `rgba(${rgb}, ${Number(alpha).toFixed(2)})`,
    )
  })
  normalized.set(value, spelled)
  return spelled
}

/** A text decoration as seen: none when its line is transparent. */
function decoration(style: CSSStyleDeclaration): string {
  const line = style.getPropertyValue('text-decoration-line')
  const color = normalizeColors(style.getPropertyValue('text-decoration-color'))
  return line === 'none' || /rgba\([^)]*, 0(?:\.00)?\)$/u.test(color) ? 'none' : `${line} ${color}`
}

/** Content only assistive technology perceives (`sr-only` and friends) is not painted. */
export function visuallyHidden(element: Element, style: CSSStyleDeclaration): boolean {
  const box = element.getBoundingClientRect()
  return (
    (box.width <= 1 && box.height <= 1 && style.overflow === 'hidden') ||
    style.clipPath.includes('inset(50%)') ||
    /rect\(0(?:px)?,? 0(?:px)?,? 0(?:px)?,? 0(?:px)?\)/u.test(style.getPropertyValue('clip'))
  )
}

export function visible(element: Element, cache?: OpacityCache): boolean {
  const box = element.getBoundingClientRect()
  return (box.width > 0 || box.height > 0) && getComputedStyle(element).visibility !== 'hidden' && effectiveOpacity(element, cache) > 0.01
}

export function describe(element: Element): string {
  const id = element.getAttribute('data-entity-id')
  const classes = (element.getAttribute('class') ?? '').trim().split(/\s+/u).filter(Boolean).slice(0, 2)
  return `${element.tagName.toLowerCase()}${classes.map(name => `.${name}`).join('')}${id === null ? '' : `[data-entity-id="${id}"]`}`
}

/** A categorical part's colours, as `paintOf` records them: its background and fill. */
const categoricalColors = (style: CSSStyleDeclaration) =>
  ['background-color', 'fill'].map(name => normalizeColors(style.getPropertyValue(name))).join('|')

/**
 * Paint and visible text of an entity element and its parts, excluding nested entity elements; what each draws in its
 * `::before` and `::after` included. A part marked
 * `data-projections-category` paints a categorical colour: its fill and background, and its pseudo-elements', are
 * recorded by key instead (`key::before`, `key::after`). Generated text counts as text. An element with marks sized
 * by a shared scale (`data-projections-scale`) or a list in the union's order (`data-projections-order`) is read
 * again as it compares across revisions (`across`): each mark's sizes by scale, its size-bearing paint without its
 * lengths, and the list's items in a canonical order; so is one holding text about the view around it
 * (`data-projections-context`), which that reading leaves out. The plain reading keeps the order, paint and context
 * as drawn, for comparisons within one revision.
 */
export type {ScaledMark} from './ordered.js'

/** How an entity element reads across revisions (see `paintOf`). */
export interface AcrossRevisions {
  paint: string
  text: string
  scaled: ScaledMark[]
}

const marked = '[data-projections-scale], [data-projections-order], [data-projections-context]'

export function paintOf(
  element: Element,
  cache: OpacityCache = new Map(),
): {paint: string; text: string; categories: Record<string, string>; across?: AcrossRevisions} {
  const plain = read(element, false, ['data-entity-id'], cache)
  const across =
    element.matches(marked) || element.querySelector(marked)
      ? read(element, true, ['data-entity-id', 'data-projections-context'], cache)
      : undefined
  return {
    paint: plain.paint,
    text: plain.text,
    categories: plain.categories,
    ...(across ? {across: {paint: across.paint, text: across.text, scaled: across.scaled}} : {}),
  }
}

/** `element` read within one revision or across them (see `paintOf`), leaving out the parts marked with any of `skipped`. */
function read(
  element: Element,
  acrossRevisions: boolean,
  skipped: readonly string[],
  cache: OpacityCache,
): AcrossRevisions & {categories: Record<string, string>} {
  // Where a part's paint, text and scaled marks go: the sample's, or (in an ordered list) its item's, to sort.
  let sink: Sink = {paint: [], text: [], scaled: []}
  const sample = sink
  const categories: Record<string, string> = {}
  const visit = (node: Element, root: boolean) => {
    const {paint, text} = sink
    // A nested entity is read as its own. What describes the view around the item rather than the item (the SDK's
    // `contextAttribute`) differs between views of one revision as what they show differs: it is read within one
    // revision, as it holds or changes there, but not across revisions, even when it is the element read.
    if (skipped.some(name => node.hasAttribute(name) && !(root && name === 'data-entity-id'))) return
    // Tooltips, metadata and SVG definitions aren't painted themselves.
    if (
      [
        'title',
        'desc',
        'metadata',
        'script',
        'style',
        'template',
        'defs',
        'clipPath',
        'mask',
        'pattern',
        'linearGradient',
        'radialGradient',
        'symbol',
        'marker',
      ].includes(node.localName)
    ) {
      return
    }
    const opacity = effectiveOpacity(node, cache)
    if (opacity <= 0.01) return
    const style = getComputedStyle(node)
    if (visuallyHidden(node, style)) return
    // A collapsed HTML part (a zero-height slot) paints nothing; SVG lines may be zero-height.
    const box = node.getBoundingClientRect()
    if (
      !root &&
      !(node instanceof SVGElement) &&
      (box.width === 0 || box.height === 0) &&
      (!node.children.length || style.overflow !== 'visible')
    ) {
      return
    }
    if (style.visibility !== 'hidden') {
      const category = node.getAttribute('data-projections-category')
      const categorical = (name: string) => category !== null && (name === 'background-color' || name === 'fill')
      const scale = acrossRevisions ? node.getAttribute('data-projections-scale') : null
      // A mark sized by a shared scale draws its value in its box, a gradient's stops or a ring's dash: across
      // revisions those are recorded by scale, for the endpoint checks to compare by one factor per scale.
      const mark: ScaledMark | undefined = scale === null ? undefined : {scale, size: [round(box.width), round(box.height)], lengths: []}
      if (mark) sink.scaled.push(mark)
      const scaled = (property: string, value: string) => {
        if (!mark) return value
        const taken = scaledValue(property, value)
        mark.lengths.push(...taken.lengths.map(round))
        return taken.paint
      }
      // Categorical text (a name in its category's color) keeps a color of its own, apart from its category's fill.
      if (category !== null) categories[node instanceof SVGTextContentElement ? `${category}::text` : category] = categoricalColors(style)
      const line = (name: string, painted: CSSStyleDeclaration, alpha: number) =>
        `${name}:${paintProperties
          .map(property =>
            categorical(property)
              ? `category(${category})`
              : property === 'text-decoration'
                ? decoration(painted)
                : scaled(property, normalizeColors(painted.getPropertyValue(property))),
          )
          .join('|')}|${alpha.toFixed(2)}`
      paint.push(line(node.tagName, style, opacity))
      // What it draws in its `::before` and `::after` (an overlaid edge, a stripe, a marker) is its paint too.
      if (!(node instanceof SVGElement)) {
        for (const {pseudo, painted, alpha, generated} of pseudoPaints(node, opacity)) {
          paint.push(line(`${node.tagName}-${pseudo}`, painted, alpha))
          if (category !== null) categories[`${category}::${pseudo}`] = categoricalColors(painted)
          if (generated) text.push(generated)
        }
      }
      for (const child of node.childNodes) {
        if (child.nodeType === Node.TEXT_NODE && child.textContent?.trim()) text.push(child.textContent.trim())
      }
    }
    if (!acrossRevisions || !node.hasAttribute('data-projections-order')) {
      for (const child of node.children) visit(child, false)
      return
    }
    // A list in the union's order (`data-projections-order`): its items are read in a canonical order, so the same
    // items read the same whichever revision's order they stand in.
    const outer = sink
    const items = [...node.children].map(child => {
      sink = {paint: [], text: [], scaled: []}
      visit(child, false)
      return sink
    })
    sink = outer
    appendCanonically(sink, items)
  }
  visit(element, true)
  return {paint: sample.paint.join(';'), text: sample.text.join(' '), categories, scaled: sample.scaled}
}

export const px = (value: string) => Number.parseFloat(value) || 0
export function colorAlpha(color: string): number {
  if (!color || color === 'transparent' || color === 'none') return 0
  const slash = /\/\s*([\d.]+)(%?)\s*\)$/u.exec(color)
  if (slash) return slash[2] ? Number(slash[1]) / 100 : Number(slash[1])
  const rgba = /^rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\s*\)$/u.exec(color)
  return rgba ? Number(rgba[1]) : 1
}
