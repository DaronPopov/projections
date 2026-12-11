// What reads as words: the rule a renderer picks a label's font by today (the graph renderer's labels). It is a text
// heuristic, kept only until those labels are declared (docs/design/text-heuristics-audit.md); new code must not use
// it (AGENTS.md#invariants). The `code-font` check's other half, `codeIn`, lives in the testing package.
import {proseCertainWords, proseMinimumWords} from '../constants.js'

/** Punctuation a sentence puts before a token, and after it (a closing bracket only when the token didn't open it). */
const leading = /^[("'“‘[]+/u
const closing = new Set('"\'”’,;!?…')

/** Whether a token ends in a bracket it didn't open, as `getPayload())` does. */
const unopened = (word: string, open: string, close: string) => word.endsWith(close) && word.split(open).length < word.split(close).length

/**
 * A token without the punctuation a sentence puts around it: `(see getPayload()).` is `getPayload()`. A full stop or
 * colon at its end ends a sentence or a label, though a run of dots (`..`) stays.
 */
function bare(token: string): string {
  let word = token.replace(leading, '')
  for (;;) {
    const last = word.at(-1)
    if (last === undefined) return word
    const stop = (last === '.' || last === ':') && word.length > 1 && !word.slice(0, -1).endsWith('.')
    if (!closing.has(last) && !stop && !unopened(word, '(', ')') && !unopened(word, '[', ']')) return word
    word = word.slice(0, -1)
  }
}

/** The words of a text, each without the punctuation a sentence puts around it. */
function tokens(text: string): string[] {
  return text.split(/\s+/u).map(bare).filter(Boolean)
}

/** Words most sentences have and commands rarely do. */
const functionWords = new Set(
  'a an and are as at be by each for from has have if in into is it its no not of on or than that the then this to was when where which while with without'.split(
    ' ',
  ),
)

/**
 * Whether `text` reads as prose: a sentence of at least four plain words (letters only, capitalized at most at the
 * start, so no camelCase, acronyms, numbers or symbols) with a word such as "the" or "of" among them, starting with a
 * capital or ending in a full stop; or at least six plain words. No code is among them, and no bracket, brace or `=`,
 * so a command (`bundle exec rails server`), a type (`timestamp with time zone`), a query (`SELECT id FROM users`) or
 * an expression (`name in (api, web)`) is not prose.
 */
export function readsAsProse(text: string): boolean {
  if (/[()[\]{}<>=]/u.test(text)) return false
  const words = tokens(text)
  if (words.length < proseMinimumWords) return false
  if (!words.every(word => /^[A-Za-z][a-z]*(?:['’][a-z]+)?$/u.test(word))) return false
  if (words.length >= proseCertainWords) return true
  const sentence = /^[A-Z]/u.test(text.trim()) || /[.!?…]$/u.test(text.trim())
  return sentence && words.some(word => functionWords.has(word.toLowerCase()))
}
