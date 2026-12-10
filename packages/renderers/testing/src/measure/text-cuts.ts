// Text cut short with an ellipsis where it had room to wrap (probe call `textCuts`): the wrap-before-truncating rule.
import type {TextCut} from '../types.js'
import {cutTextReported} from '../constants.js'
import {htmlCuts, scriptCuts} from './text-cuts/html.js'
import {svgCuts} from './text-cuts/svg.js'
export {breakOpportunities} from './text-cuts/shared.js'

/**
 * Text cut short with an ellipsis while it had room to wrap (the wrap-before-truncating rule): an HTML box that cuts
 * its text on one line where the text could break onto more (`htmlCuts`), HTML text a renderer cut itself
 * (`scriptCuts`), and SVG text, a graph card's label say, cut on fewer than `titleLines` lines though it could break
 * before its ellipsis (`svgCuts`). Text held to one line by design (`oneLine`), a density cut with its whole text in
 * its title (`densityCut`) and a single word too long for any line are passed by. At most `cutTextReported`.
 */
export function textCuts(root: Element = document.body): TextCut[] {
  return [...htmlCuts(root), ...scriptCuts(root), ...svgCuts(root)].slice(0, cutTextReported)
}
