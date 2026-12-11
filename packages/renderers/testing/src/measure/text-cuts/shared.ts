// What the `textCuts` measures share: the text held to one line by design, density cuts, break opportunities and cut
// marks.
import {hashMinLength} from '../../constants.js'

// The SDK's `wrapAttribute`, `kindAttribute` and `kindNoteAttribute`, spelled out: the probe imports nothing from the SDK.
export const wrapAttribute = 'data-projections-wrap'
export const kindAttribute = 'data-projections-kind'
export const kindNoteAttribute = 'data-projections-kind-note'
// The kit's `densityCutAttribute`, spelled out.
const densityCutAttribute = 'data-projections-cut'

// The kit's `excerptAttribute`, spelled out.
const excerptAttribute = 'data-projections-excerpt'

/**
 * Text held to one line by design, which the rule passes by: change status in its reserved band or cell (a status
 * surface, and the kit's footers and status cells), whose height never changes as a change fades in or out; a graph
 * card's kind line and its note, which give way to the label under them (`kind-lines` holds where they are cut); the
 * short detail (a version) at the kind line's right; a file card's path, on its one line beside its icon; a graph's
 * footer caption, a strip whose height never changes as a focus comes and goes; and an excerpt of a long change (a diff
 * card's line, or a `ValueChange` side that starts where the two differ), whose ellipsis marks what both sides share,
 * left out (`excerptAttribute`).
 */
export const oneLine = [
  '[data-projections-surface="status"]',
  '.pk-change-footer',
  '.pk-change-status',
  `[${kindAttribute}]`,
  `[${kindNoteAttribute}]`,
  '.node-detail',
  '.file-path',
  '.graph-footer',
  `[${excerptAttribute}]`,
].join(', ')

/** The text either side of each ellipsis in `shown`, trimmed, without the empty ones. */
export function cutParts(shown: string): string[] {
  return shown
    .split('…')
    .map(part => part.trim())
    .filter(Boolean)
}

/**
 * Whether `element` is cut on purpose to keep a dense row one line (the kit's `densityCut`): inside an element marked
 * `data-projections-cut="density"` whose `title` holds the whole text: every part of what is shown (the text either side
 * of its ellipsis, or all of it where CSS cuts it), and more where an ellipsis left some out. A mark with no title, or
 * one that doesn't hold the text, doesn't excuse the cut: the whole text must be findable.
 */
export function densityCut(element: Element, shown: string): boolean {
  const marked = element.closest(`[${densityCutAttribute}="density"]`)
  const title = marked?.getAttribute('title')?.trim() ?? ''
  const parts = cutParts(shown)
  const held = parts.every(part => title.includes(part))
  const longer = shown.includes('…') ? title.length > parts.join('').length : title.length >= parts.join('').length
  return title !== '' && held && longer
}

const separators = /[_./\-,:\s]/u
const whitespace = /\s/u
const digit = /\p{N}/u
const lowerLetter = /\p{Ll}/u
const upper = /\p{Lu}/u
const numberPoint = /^\p{N}\.\p{N}$/u
const acronymEnd = /^\p{Lu}{2}$/u
const opening = /[([<]/u
const opened = /[\p{L}\p{N}$)\]>]/u
const closing = /[)\]]/u

/** Whether the capital at `index` starts a word inside a camelCase name, as the kit's `startsCamelWord` reads it. */
function startsCamelWord(text: string, index: number): boolean {
  const previous = text.charAt(index - 1)
  const acronym = acronymEnd.test(text.slice(Math.max(0, index - 2), index))
  const wordFollows = lowerLetter.test(text.charAt(index + 1))
  return upper.test(text.charAt(index)) && (lowerLetter.test(previous) || ((digit.test(previous) || acronym) && wordFollows))
}

const hexDigit = /[0-9a-f]/iu
const wordCharacter = /[\p{L}\p{N}]/u

/**
 * The opaque hashes in `text`, as `[start, end)` ranges, as the kit's `hashRuns` finds them: each whole run of
 * `hashMinLength` or more hexadecimal digits with no letter or digit either side, which breaks nowhere inside, so a
 * hash in mixed case (`aAbB…`) is not a camelCase name.
 */
function hashRuns(text: string): [number, number][] {
  const runs: [number, number][] = []
  let index = 0
  while (index < text.length) {
    if (!hexDigit.test(text.charAt(index))) {
      index++
      continue
    }
    const start = index
    while (index < text.length && hexDigit.test(text.charAt(index))) index++
    const whole = !wordCharacter.test(text.charAt(start - 1)) && !wordCharacter.test(text.charAt(index))
    if (whole && index - start >= hashMinLength) runs.push([start, index])
  }
  return runs
}

/**
 * Where `text` may break across lines, exactly as the kit's `textBreaks` finds them (the probe imports nothing from the
 * kit, so the rules are spelled out here, and a test holds the two to each other): after a space, after a run of
 * `, . _ / - :` (never before a closing bracket, nor after the dot inside a number or version, `3.11`), before a capital
 * starting a word in a camelCase name (`HTTP|Server`, `Base64|Encoder`), and before a bracket opening an argument list
 * after a name, but nowhere inside an opaque hash (`hashRuns`).
 */
export function breakOpportunities(text: string): number[] {
  const found: number[] = []
  for (let index = 1; index < text.length; index++) {
    const previous = text.charAt(index - 1),
      current = text.charAt(index)
    const afterSeparator =
      separators.test(previous) &&
      !separators.test(current) &&
      !(closing.test(current) && !whitespace.test(previous)) &&
      !numberPoint.test(text.slice(Math.max(0, index - 2), index + 1))
    const afterSpace = whitespace.test(previous) && !whitespace.test(current)
    const opens = opening.test(current) && opened.test(previous)
    if (afterSeparator || afterSpace || opens || startsCamelWord(text, index)) found.push(index)
  }
  const hashes = hashRuns(text)
  return found.filter(index => !hashes.some(([start, end]) => index > start && index < end))
}

/**
 * A cut: an ellipsis a letter, digit or separator runs into (`miss…`, `…documentation`), not a placeholder between
 * brackets (`{…}`, a collapsed object), a `… and 3 more` or a bare `…`.
 */
export const cutMark = /[\p{L}\p{N}_./\-,:]…|…[\p{L}\p{N}_./\-,:]/u

/**
 * Whether cut text could have wrapped instead: any part of it either side of its ellipsis (the start of an end cut, the
 * end of a start cut, or both of a middle cut, `Refresh…missing episodes`) has a break opportunity.
 */
export function couldWrap(shown: string): boolean {
  return cutParts(shown).some(part => breakOpportunities(part).length > 0)
}
