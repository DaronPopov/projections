// SVG text cut short where it had room to wrap (`textCuts`).
import type {TextCut} from '../../types.js'
import {describe, visible} from '../paint.js'
import {textNodes} from '../text-breaks.js'
import {changeCutLines, titleLines} from '../../constants.js'
import {breakOpportunities, cutMark, cutPart, densityCut, kindAttribute, kindNoteAttribute, oneLine, wrapAttribute} from './shared.js'

/** A change's two sides, as the kit's diff cards key their lines (`field-0-was`, `field-0-now`): its field's key. */
const changeSide = /^(.*)-(?:was|now)$/u

/**
 * How many lines the wrapped value a line of SVG text belongs to has (`data-projections-wrap`), in its entity, and how
 * many it may take before it is cut: `titleLines` for a title or value, and `changeCutLines` for a change, whose old and
 * new sides (`-was` and `-now`) are counted together.
 */
function svgLines(text: Element, root: Element): {count: number; room: number} {
  const marked = text.closest(`[${wrapAttribute}]`) ?? text.querySelector(`[${wrapAttribute}]`)
  const key = marked?.getAttribute(wrapAttribute)
  const change = key ? changeSide.exec(key)?.[1] : undefined
  if (key === undefined || key === null) return {count: 1, room: change === undefined ? titleLines : changeCutLines}
  const holder = text.closest('[data-entity-id], [data-graph-synthetic]') ?? root
  const same = (other: string | null) => (change === undefined ? other === key : other === `${change}-was` || other === `${change}-now`)
  const count = [...holder.querySelectorAll(`[${wrapAttribute}]`)].filter(
    line => same(line.getAttribute(wrapAttribute)) && visible(line),
  ).length
  return {count, room: change === undefined ? titleLines : changeCutLines}
}

/**
 * Lines of SVG text that end (or start) in an ellipsis on fewer lines than they may take (`svgLines`), though a break
 * could wrap them.
 */
export function svgCuts(root: Element): TextCut[] {
  const found: TextCut[] = []
  for (const text of root.querySelectorAll('svg text')) {
    // A kind line is a text whose kind (and note) are marked runs inside it.
    if (text.closest(oneLine) || text.querySelector(`[${kindAttribute}], [${kindNoteAttribute}]`) || !visible(text)) continue
    const lines = text.querySelectorAll(`[${wrapAttribute}]`).length ? [...text.querySelectorAll(`[${wrapAttribute}]`)] : [text]
    for (const line of lines) {
      const shown = textNodes(line)
        .map(node => node.data)
        .join('')
      if (!cutMark.test(shown)) continue
      const {count, room} = svgLines(line, root)
      if (count >= room || breakOpportunities(cutPart(shown)).length === 0 || densityCut(line, shown)) continue
      found.push({element: describe(text.closest('[data-entity-id], [data-graph-synthetic]') ?? text), text: shown, lines: count})
    }
  }
  return found
}
