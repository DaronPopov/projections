// HTML text cut short where it had room to wrap (`textCuts`): with CSS, or by a renderer's script.
import type {TextCut} from '../../types.js'
import {describe, visible} from '../paint.js'
import {textNodes} from '../text-breaks.js'
import {drawnScale} from '../text-geometry.js'
import {overflowSlack, titleLines} from '../../constants.js'
import {breakOpportunities, couldWrap, cutMark, densityCut, oneLine} from './shared.js'

/**
 * The width the first `length` characters of `element`'s text take on its line, in its layout's CSS px: a range's box is
 * drawn scaled with any transform (a stage zoom), so it is divided by the element's `drawnScale`.
 */
function prefixWidth(element: HTMLElement, length: number, range: Range): number {
  return drawnPrefixWidth(element, length, range) / drawnScale(element)
}

/** The width the first `length` characters of `element`'s text are drawn, in the page's px. */
function drawnPrefixWidth(element: Element, length: number, range: Range): number {
  let left = length
  const nodes = textNodes(element)
  const first = nodes[0]
  if (!first) return 0
  range.setStart(first, 0)
  for (const node of nodes) {
    if (left <= node.data.length) {
      range.setEnd(node, left)
      return range.getBoundingClientRect().width
    }
    left -= node.data.length
  }
  const last = nodes.at(-1) ?? first
  range.setEnd(last, last.data.length)
  return range.getBoundingClientRect().width
}

/**
 * HTML boxes that cut their text with a CSS ellipsis (`text-overflow: ellipsis` on one line) and overflow, whose text
 * has a break opportunity whose first line fits the box: wrapped, it would show whole on more lines instead.
 */
export function htmlCuts(root: Element): TextCut[] {
  const found: TextCut[] = []
  const range = document.createRange()
  for (const element of root.querySelectorAll<HTMLElement>('*')) {
    if (element.closest('svg')) continue
    const style = getComputedStyle(element)
    if (style.textOverflow !== 'ellipsis' || !['nowrap', 'pre'].includes(style.whiteSpace)) continue
    if (element.scrollWidth <= element.clientWidth + overflowSlack) continue
    if (element.closest(oneLine) || !visible(element)) continue
    const text = textNodes(element)
      .map(node => node.data)
      .join('')
    const room = element.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight)
    const first = breakOpportunities(text)[0]
    if (first === undefined || prefixWidth(element, first, range) > room + overflowSlack || densityCut(element, text)) continue
    found.push({element: describe(element.closest('[data-entity-id]') ?? element), text: text.trim(), lines: 1})
  }
  return found
}

/** How many lines `element`'s text takes as drawn. */
function htmlLines(element: Element, range: Range): number {
  range.selectNodeContents(element)
  return new Set([...range.getClientRects()].filter(box => box.width > 0).map(box => Math.round(box.top))).size
}

/**
 * HTML text a renderer cut itself (a literal ellipsis against its text, as `cutAtBreak` or a start cut leaves it) on
 * fewer than `titleLines` lines, whose shown part could break onto another: the element holding the cut text, read
 * once each. For the kit's `BreakableText`, read the whole value across its nested spans.
 */
export function scriptCuts(root: Element): TextCut[] {
  const found: TextCut[] = []
  const seen = new Set<Element>()
  const range = document.createRange()
  for (const node of textNodes(root)) {
    const parent = node.parentElement
    if (!parent || !cutMark.test(node.data) || parent.closest('svg') || parent.closest(oneLine)) continue
    const breakable = parent.closest('.pk-breakable')
    const element = breakable && root.contains(breakable) ? breakable : parent
    if (seen.has(element) || !visible(parent)) continue
    seen.add(element)
    const shown = textNodes(element)
      .map(text => text.data)
      .join('')
    if (!couldWrap(shown) || densityCut(parent, shown)) continue
    const lines = htmlLines(element, range)
    if (lines >= titleLines) continue
    found.push({element: describe(element.closest('[data-entity-id]') ?? element), text: shown.trim(), lines})
  }
  return found
}
