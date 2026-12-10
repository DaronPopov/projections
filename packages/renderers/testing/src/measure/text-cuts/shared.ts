// What the `textCuts` measures share: the text held to one line by design, density cuts, break opportunities and cut
// marks.

// The SDK's `wrapAttribute`, `kindAttribute` and `kindNoteAttribute`, spelled out: the probe imports nothing from the SDK.
export const wrapAttribute = 'data-projections-wrap'
export const kindAttribute = 'data-projections-kind'
export const kindNoteAttribute = 'data-projections-kind-note'
// The kit's `densityCutAttribute`, spelled out.
const densityCutAttribute = 'data-projections-cut'

/**
 * Text held to one line by design, which the rule passes by: change status in its reserved band or cell (a status
 * surface, and the kit's footers and status cells), whose height never changes as a change fades in or out; a graph
 * card's kind line and its note, which give way to the label under them (`kind-lines` holds where they are cut); the
 * short detail (a version) at the kind line's right; and a graph's footer caption, a strip whose height never changes
 * as a focus comes and goes.
 */
export const oneLine = [
  '[data-projections-surface="status"]',
  '.pk-change-footer',
  '.pk-change-status',
  `[${kindAttribute}]`,
  `[${kindNoteAttribute}]`,
  '.node-detail',
  '.graph-footer',
].join(', ')

/**
 * Whether `element` is cut on purpose to keep a dense row one line (the kit's `densityCut`): inside an element marked
 * `data-projections-cut="density"` whose `title` holds more than the text shown, the whole of it. A mark with no title,
 * or one no longer than what shows, doesn't excuse the cut: the whole text must be findable.
 */
export function densityCut(element: Element, shown: string): boolean {
  const marked = element.closest(`[${densityCutAttribute}="density"]`)
  const title = marked?.getAttribute('title')?.trim() ?? ''
  return title.length > shown.replace('…', '').trim().length
}

const space = /\s/u
const separator = /[_./\-,:]/u
const lowerLetter = /\p{Ll}/u
const upper = /\p{Lu}/u
const opening = /[([<]/u
const named = /[\p{L}\p{N}$)\]>]/u

/**
 * Where `text` may break across lines, as the kit's `textBreaks` finds them, near enough to tell text that could wrap
 * from one long word: after a space, after a separator, before a capital inside a camelCase name, and before a bracket
 * that opens an argument list after a name.
 */
export function breakOpportunities(text: string): number[] {
  const found: number[] = []
  for (let index = 1; index < text.length; index++) {
    const previous = text.charAt(index - 1),
      current = text.charAt(index)
    const afterSpace = space.test(previous) && !space.test(current)
    const afterSeparator = separator.test(previous) && !separator.test(current) && !space.test(current)
    const camel = upper.test(current) && lowerLetter.test(previous)
    const opens = opening.test(current) && named.test(previous)
    if (afterSpace || afterSeparator || camel || opens) found.push(index)
  }
  return found
}

/**
 * A cut: an ellipsis a letter, digit or separator runs into (`miss…`, `…documentation`), not a placeholder between
 * brackets (`{…}`, a collapsed object), a `… and 3 more` or a bare `…`.
 */
export const cutMark = /[\p{L}\p{N}_./\-,:]…|…[\p{L}\p{N}_./\-,:]/u

/** The text up to a cut's ellipsis, or after it when the text was cut at its start (`…documentation`). */
export function cutPart(line: string): string {
  const at = line.indexOf('…')
  const before = line.slice(0, at).trim()
  return before || line.slice(at + 1).trim()
}
