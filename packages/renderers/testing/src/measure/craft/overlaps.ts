// Lines of SVG text in a unit painted over one another (probe call `craft`): a card's kind line run into its detail.
import {describe} from '../paint.js'
import {shown} from './shared.js'

/** Lines must overlap by more than this, in CSS px, along the line to be painted over one another. */
const along = 1
/** And by more than this share of the shorter line's height across it: stacked lines whose boxes graze are apart. */
const across = 0.5

/**
 * Pairs of SVG text elements, painted, that one unit draws (`unitSelector`, the innermost unit holding them; each unit
 * nested in `unit` is looked at alike) and that overlap: on one line, by more than a pixel; on stacked lines, by more than
 * half the shorter one's height. Each with how far they overlap along the line, in CSS px.
 */
export function overlappingText(unit: Element, unitSelector: string): {a: string; b: string; overlap: number}[] {
  const owners = new Map<Element, SVGTextElement[]>()
  for (const text of unit.querySelectorAll('text')) {
    if (text.parentElement?.closest('text') || text.textContent.trim() === '' || !shown(text)) continue
    const owner = text.closest(unitSelector) ?? unit
    owners.set(owner, [...(owners.get(owner) ?? []), text])
  }
  return [...owners.values()].flatMap(overlapping)
}

function overlapping(elements: readonly SVGTextElement[]): {a: string; b: string; overlap: number}[] {
  const texts = elements.map(text => ({text, rect: text.getBoundingClientRect()}))
  const pairs: {a: string; b: string; overlap: number}[] = []
  for (const [i, first] of texts.entries()) {
    for (const second of texts.slice(i + 1)) {
      const a = first.rect,
        b = second.rect
      const sideways = Math.min(a.right, b.right) - Math.max(a.left, b.left)
      const upright = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
      if (sideways > along && upright > across * Math.min(a.height, b.height)) {
        pairs.push({a: describe(first.text), b: describe(second.text), overlap: Math.round(sideways * 10) / 10})
      }
    }
  }
  return pairs
}
