// Text drawn cut or out of its box: glyphs an ancestor's overflow cuts, and a line running past the side of its box.
import {fontMetrics} from './labels.js'
import {canvasContext, describe, effectiveOpacity, px, visuallyHidden} from './paint.js'

/**
 * How far past an edge text may reach before it counts, in CSS px: a pixel, for layout's rounding and for capitals'
 * ink, which the canvas measures a fraction of a pixel taller than the `cap` a trimmed box ends at.
 */
const textTolerance = 1

interface Edges {
  top: number
  bottom: number
  left: number
  right: number
}

/** How far glyphs reach above and below their baseline, unscaled. */
interface Ink {
  ascent: number
  descent: number
}

/** A text node to measure: its words' line fragments as drawn, its font's baseline and ink, and its drawn scale. */
interface Measured {
  node: Text
  text: string
  fragments: DOMRect[]
  /** The baseline's depth under a fragment's top, unscaled. */
  baseline: number
  /** Its font, for the canvas, and the ink of all its glyphs: an upper bound on any line's. */
  font: string
  ink: Ink
  scale: number
  /** The box holding its lines: the nearest ancestor that isn't inline. */
  block: HTMLElement
}

const everywhere: Edges = {top: -Infinity, bottom: Infinity, left: -Infinity, right: Infinity}

/** The ink of `text` in `font`, from the glyphs the canvas draws. */
function inkOf(font: string, text: string): Ink | undefined {
  const context = canvasContext()
  if (!context || !text) return undefined
  context.font = font
  const metrics = context.measureText(text)
  return {ascent: metrics.actualBoundingBoxAscent, descent: metrics.actualBoundingBoxDescent}
}

/** How much an element is drawn scaled from its layout: its drawn height over its laid-out height, 1 when it has none. */
function drawnScale(element: HTMLElement): number {
  return element.offsetHeight > 0 ? element.getBoundingClientRect().height / element.offsetHeight : 1
}

/** An element's padding box as drawn, where its overflow clips (`overflow: clip` past its `overflow-clip-margin`). */
function paddingBox(element: HTMLElement, style: CSSStyleDeclaration): Edges {
  const box = element.getBoundingClientRect()
  const scale = drawnScale(element)
  const margin = style.overflowY === 'clip' ? px(/[\d.]+px/u.exec(style.getPropertyValue('overflow-clip-margin'))?.[0] ?? '0') * scale : 0
  return {
    top: box.top + px(style.borderTopWidth) * scale - margin,
    bottom: box.bottom - px(style.borderBottomWidth) * scale + margin,
    left: box.left + px(style.borderLeftWidth) * scale,
    right: box.right - px(style.borderRightWidth) * scale,
  }
}

/** A text node's words without the white space around them, which may hang past a line's end. */
function wordsRange(node: Text): Range {
  const range = document.createRange()
  range.setStart(node, node.data.search(/\S/u))
  range.setEnd(node, node.data.trimEnd().length)
  return range
}

function snippet(text: string): string {
  const words = text.trim().replaceAll(/\s+/gu, ' ')
  return words.length > 40 ? `${words.slice(0, 39)}…` : words
}

/** A painted text node's measurements, or nothing for text that isn't drawn as HTML text. */
function measured(node: Node): Measured | undefined {
  const parent = node.parentElement
  if (!(node instanceof Text) || !node.data.trim() || !(parent instanceof HTMLElement)) return undefined
  if (parent.closest('svg, script, style, [data-projections-host-overlay]')) return undefined
  const style = getComputedStyle(parent)
  if (style.visibility === 'hidden' || visuallyHidden(parent, style) || effectiveOpacity(parent) <= 0.01) return undefined
  const fragments = [...wordsRange(node).getClientRects()].filter(rect => rect.width > 0 && rect.height > 0)
  const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
  const ink = inkOf(font, node.data.trim())
  if (!fragments.length || !ink) return undefined
  let block = parent
  while (['inline', 'contents'].includes(getComputedStyle(block).display) && block.parentElement instanceof HTMLElement) {
    block = block.parentElement
  }
  return {node, text: snippet(node.data), fragments, baseline: fontMetrics(style).ascent, font, ink, scale: drawnScale(block), block}
}

/**
 * The characters of a text node drawn on one line fragment between two x positions: what an ellipsis, or a clip
 * across, leaves showing.
 */
function shown(text: Measured, fragment: DOMRect, left: number, right: number): string {
  const range = document.createRange()
  let characters = ''
  for (let index = 0; index < text.node.data.length; index++) {
    range.setStart(text.node, index)
    range.setEnd(text.node, index + 1)
    const rect = range.getBoundingClientRect()
    const middle = (rect.left + rect.right) / 2
    const onLine = rect.width > 0 && Math.abs(rect.top - fragment.top) < 1
    if (onLine && middle > left && middle < right) characters += text.node.data.charAt(index)
  }
  return characters.trim()
}

/**
 * How far `box` cuts into glyphs of `ink` on the baseline at `baseline`, of what nearer clips leave `visible`: nothing
 * when it holds them, or when they are hidden whole.
 */
function cutAt(
  baseline: number,
  ink: Ink,
  box: Edges,
  visible: Edges,
  scale: number,
): {amount: number; side: 'top' | 'bottom'} | undefined {
  const top = Math.max(baseline - ink.ascent * scale, visible.top)
  const bottom = Math.min(baseline + ink.descent * scale, visible.bottom)
  if (top >= Math.min(bottom, box.bottom) || bottom <= box.top) return undefined
  const [below, above] = [(bottom - box.bottom) / scale, (box.top - top) / scale]
  if (below <= textTolerance && above <= textTolerance) return undefined
  return below >= above ? {amount: below, side: 'bottom'} : {amount: above, side: 'top'}
}

/**
 * How far a clip box cuts into a text's glyphs, and on which side, of what nearer clips leave `visible`. Each line is
 * measured by all of the text's glyphs first and, where that finds a cut, again by only the characters showing on it.
 */
function cutBy(text: Measured, box: Edges, visible: Edges): {amount: number; side: 'top' | 'bottom'} | undefined {
  const [left, right] = [Math.max(box.left, visible.left), Math.min(box.right, visible.right)]
  for (const fragment of text.fragments) {
    if (fragment.right <= left || fragment.left >= right) continue
    const baseline = fragment.top + text.baseline * text.scale
    if (!cutAt(baseline, text.ink, box, visible, text.scale)) continue
    const ink = inkOf(text.font, shown(text, fragment, left, right))
    const cut = ink && cutAt(baseline, ink, box, visible, text.scale)
    if (cut) return cut
  }
  return undefined
}

/**
 * The nearest ancestor whose overflow cuts part of a text's glyphs, and by how much. Glyphs a nearer clip or scroll
 * container hides aren't cut by one further out; a line clamp hides lines whole.
 */
function cutGlyphs(text: Measured): {clipper: HTMLElement; amount: number; side: string} | undefined {
  let visible = everywhere
  for (let node: HTMLElement | null = text.block; node && node !== document.documentElement; node = node.parentElement) {
    const style = getComputedStyle(node)
    if ((style.getPropertyValue('-webkit-line-clamp') || 'none') !== 'none') return undefined
    const [across, down] = [style.overflowX !== 'visible', style.overflowY !== 'visible']
    if (!across && !down) continue
    const box = paddingBox(node, style)
    if (['hidden', 'clip'].includes(style.overflowY) && !visuallyHidden(node, style)) {
      const cut = cutBy(text, box, visible)
      if (cut) return {clipper: node, ...cut}
    }
    visible = {
      top: down ? Math.max(visible.top, box.top) : visible.top,
      bottom: down ? Math.min(visible.bottom, box.bottom) : visible.bottom,
      left: across ? Math.max(visible.left, box.left) : visible.left,
      right: across ? Math.min(visible.right, box.right) : visible.right,
    }
  }
  return undefined
}

/** How far one line of text runs past the side of the box holding it, when that box lets it show. */
function spill(text: Measured): {amount: number; side: string} | undefined {
  const style = getComputedStyle(text.block)
  const [fragment] = text.fragments
  if (style.overflowX !== 'visible' || text.fragments.length !== 1 || !fragment) return undefined
  const box = paddingBox(text.block, style)
  const [right, left] = [(fragment.right - box.right) / text.scale, (box.left - fragment.left) / text.scale]
  if (right <= textTolerance && left <= textTolerance) return undefined
  return right >= left ? {amount: right, side: 'right'} : {amount: left, side: 'left'}
}

const rounded = (value: number) => Math.round(value * 10) / 10

/**
 * Text drawn cut or out of its box:
 *
 * - glyphs an ancestor's `overflow` (hidden or clip in the block direction) cuts part of, measured from the glyphs' own
 *   ink above and below the baseline. A box trimmed to its capitals and baseline (`text-box`) that also hides its
 *   overflow, say to truncate with an ellipsis, cuts its descenders unless it pads them back as the kit's `pk-label`
 *   does. Text an ellipsis or a line clamp hides whole, or that a scroll container scrolls out of view, isn't cut;
 * - one line of text that runs past the side of the box holding it (a line number wider than its gutter), over
 *   whatever is beside it.
 *
 * Text in SVG, visually hidden text and host overlays aren't checked. One finding per element, at most ten.
 */
export function cutText(root: Element = document.body): string[] {
  const found = new Map<string, string>()
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node && found.size < 10; node = walker.nextNode()) {
    const text = measured(node)
    if (!text) continue
    const cut = cutGlyphs(text)
    if (cut && !found.has(describe(cut.clipper))) {
      found.set(
        describe(cut.clipper),
        `${describe(cut.clipper)} cuts ${rounded(cut.amount)}px off the ${cut.side} of the glyphs of "${text.text}": a box trimmed to its capitals and baseline (text-box) that hides its overflow cuts its descenders, so pad it back to its line height (the kit's \`pk-label\`) or clip only the inline direction`,
      )
    }
    const out = spill(text)
    if (out && !found.has(describe(text.block))) {
      found.set(
        describe(text.block),
        `${describe(text.block)}'s text "${text.text}" runs ${rounded(out.amount)}px past its ${out.side} edge: size the box for its text (a \`pk-label\` is border-box, so a width in \`ch\` must hold its padding too)`,
      )
    }
  }
  return [...found.values()]
}
