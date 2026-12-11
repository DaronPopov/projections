// Text set in the wrong font: code in the UI font, or words in the monospace font (probe call `craft`, the `code-font`
// check). What counts as code and as words is `codeIn` and `readsAsProse`.
import {canvasContext, describe} from '../paint.js'
import {codeIn, readsAsProse, type CodeShape} from './code-text.js'
import {declaredFontAttribute, labelRunAttribute} from '@githubnext/projections-renderer-sdk/presentation'
import {shown} from './shared.js'

/** One run of text in the wrong font: where it is, what it says, and what kind of code it looks like. */
export interface FontFinding {
  /** `code`: code set in the UI font; `prose`: words set in the monospace font. */
  kind: 'code' | 'prose'
  /** The run's unit (or, outside any unit, the element laying it out), as `describe` names it. */
  unit: string
  /** The code found (`code`), or the run's text, cut at 80 characters (`prose`). */
  text: string
  shape?: CodeShape
  /**
   * The format the run's label declares (`labelRunAttribute`), when it is a run of an item's label: the label's format
   * (its extractor's `labelFormat` or `labelParts`, or its kind's) is what to correct, not the renderer.
   */
  declared?: 'code' | 'text'
}

const unitSelector = '[data-projections-unit], [data-entity-id]'

/** The format a label run's element declares (`labelRunAttribute`), as a finding's `declared`; none outside a label. */
function declaredOf(label: Element | null): Pick<FontFinding, 'declared'> {
  const format = label?.getAttribute(labelRunAttribute)
  if (format === 'code') return {declared: 'code'}
  if (format === 'text') return {declared: 'text'}
  return {}
}

/** Whether each computed font is monospace: narrow and wide glyphs measure the same in it (see `identifierFonts`). */
function monospaceTest(): (style: CSSStyleDeclaration) => boolean {
  const context = canvasContext()
  const known = new Map<string, boolean>()
  return style => {
    const family = style.fontFamily
    const cached = known.get(family)
    if (cached !== undefined) return cached
    let mono = /mono|menlo|consol|courier/iu.test(family)
    if (context) {
      context.font = `40px ${family}`
      mono = Math.abs(context.measureText('iiiiiiiiii').width - context.measureText('MMMMMMMMMM').width) <= 1
    }
    known.set(family, mono)
    return mono
  }
}

/**
 * The element a text node's line is laid out in: its nearest ancestor that isn't inline (an inline block, such as a
 * chip or a value list's item, is its own), or in SVG its `text`. The kit's `BreakableText` parts are inline: they
 * split one value at its break opportunities.
 */
function containerOf(element: Element): Element {
  const text = element.closest('text')
  if (text) return text
  for (let node: Element | null = element; node; node = node.parentElement) {
    if (node.matches('.pk-breakable, .pk-unbreakable, .pk-wbr')) continue
    const {display} = getComputedStyle(node)
    if (display !== 'inline' && display !== 'contents') return node
  }
  return element
}

/** White space that keeps a text's spaces and line breaks as written; `pre-line` collapses spaces, so isn't one. */
const keptSpaces = new Set(['pre', 'pre-wrap', 'break-spaces'])

/**
 * Whether text in `element` is a document's own, quoted as written: it, or an ancestor up to `container`, the element
 * laying the text out, is `pre` (or a `textarea`) or keeps its spaces (`white-space: pre`, `pre-wrap` or
 * `break-spaces`), as source listings and the lines of a text diff do.
 */
function verbatim(element: Element, container: Element): boolean {
  if (element.closest('pre, textarea')) return true
  for (let node: Element | null = element; node; node = node.parentElement) {
    if (keptSpaces.has(getComputedStyle(node).whiteSpace)) return true
    if (node === container) break
  }
  return false
}

/**
 * Runs of text in the wrong font. A run is the text of consecutive text nodes laid out in one element in one font
 * (code or not), so code split by markup (`BreakableText`) reads whole; white space between two nodes joins them, in
 * whichever font it is set. A run in the UI font that holds code (`codeIn`) and one in the monospace font that reads
 * as words (`readsAsProse`) are reported, once for each unit, kind and text. Text in an element whose font the renderer
 * declared (`declaredFontAttribute`, a kit component's `font`) is left out: the declaration says what it is. A
 * document's own text, quoted as written
 * (`verbatim`), is a run of its own and left out: it is neither code nor words of the renderer's. Text only assistive
 * technology hears, or that isn't painted, is left out.
 */
export function codeFonts(root: Element = document.body): FontFinding[] {
  const monospace = monospaceTest()
  const runs: {container: Element; mono: boolean; quoted: boolean; text: string; label: Element | null}[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement
    const text = node.textContent ?? ''
    if (!parent || !text || parent.closest('script, style, title, desc')) continue
    const container = containerOf(parent)
    // A font the renderer declared says what its text is: a message in words that quotes `v0.32.0` is still words.
    // It ends the run before it, as quoted text does, so the text on either side never joins into a token across it.
    if (parent.closest(`[${declaredFontAttribute}]`)) {
      runs.push({container, mono: false, quoted: true, text: '', label: null})
      continue
    }
    if (!shown(parent)) continue
    const last = runs.at(-1)
    // Space between words separates them in whichever font it is set, and starts no run of its own.
    if (!text.trim()) {
      if (last?.container === container) last.text += text
      continue
    }
    const mono = monospace(getComputedStyle(parent))
    const quoted = verbatim(parent, container)
    // A run of an item's label is judged on its own: it never joins the text of a neighbouring run.
    const label = parent.closest(`[${labelRunAttribute}]`)
    if (last?.container === container && last.mono === mono && last.quoted === quoted && last.label === label) last.text += text
    else runs.push({container, mono, quoted, text, label})
  }
  const found = new Map<string, FontFinding>()
  for (const {container, mono, quoted, text, label} of runs) {
    if (quoted) continue
    const unit = describe(container.closest(unitSelector) ?? container)
    const declared = declaredOf(label)
    if (mono) {
      if (!readsAsProse(text)) continue
      const words = text.replaceAll(/\s+/gu, ' ').trim()
      found.set(`prose|${unit}|${words}`, {kind: 'prose', unit, text: words.length > 80 ? `${words.slice(0, 79)}…` : words, ...declared})
    } else {
      const code = codeIn(text)
      if (code) found.set(`code|${unit}|${code.text}`, {kind: 'code', unit, text: code.text, shape: code.shape, ...declared})
    }
  }
  return [...found.values()]
}
