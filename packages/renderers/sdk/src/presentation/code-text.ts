// What text looks like code and what reads as words: the one rule the `code-font` check holds renderers to and a
// renderer picks a label's font by (the graph renderer's labels). Pure functions of a string, so they can be tested
// without a page.
import {proseCertainWords, proseMinimumWords} from '../constants.js'

/** The kinds of code `codeIn` recognizes, each named in the check's message. */
export type CodeShape = 'path' | 'handler' | 'flag' | 'identifier' | 'expression' | 'version'

/** A piece of code found in text: the token and what kind of code it looks like. */
export interface CodeMatch {
  /** The token that looks like code, without the punctuation a sentence puts around it. */
  text: string
  /** What kind of code it looks like, as the check's message names it. */
  shape: CodeShape
}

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

/** Each shape, tried in order on a whole token. */
const shapes: [CodeShape, (token: string) => boolean][] = [
  // `--force`, `--max-old-space-size=4096`.
  ['flag', token => /^--[a-z][\w-]*(?:=\S+)?$/iu.test(token)],
  // `1.2.3`, `v4`, `^18.2.0`, `>=1.4.0-rc.1`.
  ['version', token => /^[v^~<>=]*\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/u.test(token) || /^v\d+(?:\.\d+)*$/u.test(token)],
  // `EmbedController@getPayload`, `actions/checkout@v5`, `lodash@4.17.21`.
  ['handler', token => /^@?[\w$\\./-]*\w@[\w$.^~-]*\w$/u.test(token)],
  ['path', isPath],
  ['identifier', isIdentifier],
  // `throttle:60,1,embeds`, `node:22`, `env=production`.
  ['expression', token => !token.includes('//') && /^[A-Za-z_][\w.-]*[:=][\w.*/-]+(?:,[\w.*/-]+)*$/u.test(token)],
]

/**
 * A route or file path: `/api/embeds/{embed}`, `./src`, `.github`, `src/app/main.ts`, `a/b/c`, `@scope/name`. Words
 * joined by one slash (`and/or`, `TCP/IP`, `1/2`) are not paths.
 */
function isPath(token: string): boolean {
  if (!/[a-z]/iu.test(token)) return false
  if (/^\.[a-z][\w.-]*$/u.test(token)) return true
  if (!token.includes('/')) return false
  if (/^(?:~|\.{1,2})?\/[\w{:$*]/u.test(token)) return true
  if (/^@[\w-]+\/[\w.-]+$/u.test(token)) return true
  if (/\/(?:\{[\w-]+\}|:[a-z_]\w*)/iu.test(token)) return true
  if ((token.match(/\//gu) ?? []).length >= 2 && /^[\w.{}:$*/-]+$/u.test(token)) return true
  return /^[\w.-]+\/[\w./-]*\w\.[a-z][a-z0-9]{0,4}$/iu.test(token)
}

/**
 * An identifier no prose spells: `snake_case` or `SCREAMING_CASE`, a dotted name (`user.currentLicenseId`,
 * `config.yaml`, `process.env`), a call (`getPayload()`), a namespaced name (`Foo::bar`, `App\Http\Kernel`) or a Ruby
 * method (`Order#total`). A dotted name starts with a lowercase word of two letters or more, so `Node.js` and `e.g` are
 * words.
 */
function isIdentifier(token: string): boolean {
  if (/^_*[A-Za-z][A-Za-z0-9]*(?:_+[A-Za-z0-9]+)+_*$/u.test(token)) return true
  if (/^[a-z_$][\w$]+(?:\.[A-Za-z_$][\w$]*)+(?:\(\))?$/u.test(token)) return true
  if (/^[A-Za-z_$][\w$]*\(\)$/u.test(token)) return true
  if (/^[A-Za-z_]\w*(?:::[A-Za-z_]\w*)+$/u.test(token)) return true
  if (/^[A-Za-z_]\w*(?:\\[A-Za-z_]\w*)+$/u.test(token)) return true
  return /^[A-Z]\w*#[a-z_]\w*[?!]?$/u.test(token)
}

/** The words of a text, each without the punctuation a sentence puts around it. */
function tokens(text: string): string[] {
  return text.split(/\s+/u).map(bare).filter(Boolean)
}

/** The first piece of `text` that looks like code, or nothing when it reads as words. */
export function codeIn(text: string): CodeMatch | undefined {
  for (const token of tokens(text)) {
    for (const [shape, matches] of shapes) {
      if (matches(token)) return {text: token, shape}
    }
  }
  return undefined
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
