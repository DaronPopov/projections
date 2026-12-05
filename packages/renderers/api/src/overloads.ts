// A signature's overloads, and how they changed overload by overload.
import type {Segment} from './tokens.js'
import {pairOverloads} from './overload-pairs.js'

/** What separates a signature's overloads (`f(a: A): R; f(b: B): R`), outside any brackets or quotes. */
export const overloadSeparator = '; '

/**
 * A signature's overloads, in order: split where `; ` stands outside brackets, braces, parentheses, angle brackets
 * and quotes. One overload when there is no such place, or when its brackets don't balance.
 */
export function signatureOverloads(signature: string): string[] {
  const parts: string[] = []
  let depth = 0,
    quote: string | undefined,
    start = 0
  for (let index = 0; index < signature.length; index++) {
    const char = signature.charAt(index)
    if (quote) {
      if (char === '\\') index++
      else if (char === quote) quote = undefined
    } else if (char === '"' || char === "'" || char === '`') quote = char
    else if ('([{<'.includes(char)) depth++
    // An arrow's `>` (`=>`, `->`) closes nothing.
    else if (')]}'.includes(char) || (char === '>' && signature[index - 1] !== '=' && signature[index - 1] !== '-')) depth--
    else if (depth === 0 && signature.startsWith(overloadSeparator, index)) {
      parts.push(signature.slice(start, index))
      start = index + overloadSeparator.length
    }
    if (depth < 0) return [signature]
  }
  if (depth !== 0 || quote) return [signature]
  parts.push(signature.slice(start))
  return parts
}

/** One overload of a changed signature: the same in both revisions, only in one, or changed, with its runs. */
export type OverloadChange =
  | {kind: 'same' | 'removed' | 'added'; text: string}
  | {kind: 'changed'; before: string; after: string; segments: Segment[]}

/**
 * How a signature's overloads changed, overload by overload, in order; undefined when neither revision has more than
 * one. Overloads the same in both anchor the rest; between anchors, a removed and an added overload alike enough (half
 * their tokens shared) are one overload changed, most alike first and never out of order, so a one-token change to one
 * of thirty overloads marks only that token.
 */
export function overloadChanges(before: string, after: string): OverloadChange[] | undefined {
  const a = signatureOverloads(before),
    b = signatureOverloads(after)
  if (a.length < 2 && b.length < 2) return undefined
  // The longest common subsequence of identical overloads.
  const width = b.length + 1
  const table = new Uint32Array((a.length + 1) * width)
  const longest = (i: number, j: number) => table[i * width + j] ?? 0
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i * width + j] = a[i] === b[j] ? longest(i + 1, j + 1) + 1 : Math.max(longest(i + 1, j), longest(i, j + 1))
    }
  }
  const changes: OverloadChange[] = []
  let i = 0,
    j = 0,
    gapA = 0,
    gapB = 0
  while (i < a.length || j < b.length) {
    const same = a[i]
    if (same !== undefined && same === b[j]) {
      changes.push(...pairOverloads(a.slice(gapA, i), b.slice(gapB, j)), {kind: 'same', text: same})
      gapA = ++i
      gapB = ++j
    } else if (i < a.length && (j === b.length || longest(i + 1, j) >= longest(i, j + 1))) {
      i++
    } else {
      j++
    }
  }
  changes.push(...pairOverloads(a.slice(gapA), b.slice(gapB)))
  return changes
}
