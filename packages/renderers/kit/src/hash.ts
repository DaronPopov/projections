// Opaque hashes (a digest, a commit) as one token, and a word too long for a line cut short.
import {hashMinLength, hashShownLength} from './constants.js'

/**
 * A run of hexadecimal digits as long as a hash, with anything but a letter or digit after it: a separator (`…f5d24b,`)
 * or a closing bracket or quote (`…f5d24b)`), which `hashRuns` ends it before too.
 */
const hashRun = new RegExp(`^[0-9a-f]{${hashMinLength},}[^\\p{L}\\p{N}]*$`, 'iu')

/**
 * The hash rule: whether a segment of text (`textSegments`) is an opaque hash (a SHA-256 digest, a Git commit), at
 * least `hashMinLength` hexadecimal digits. A hash is one token: it never breaks inside, and takes a line of its own
 * when it doesn't fit after what comes before it; only one too long even for a line of its own is cut, at a stable
 * length (`hashShownLength` digits, its start, which identifies it), not wherever the line ends.
 */
export function isOpaqueHash(segment: string): boolean {
  return hashRun.test(segment.trim())
}

const hexDigit = /[0-9a-f]/iu
/** A letter or digit: next to a run of hexadecimal digits, part of the same word, so the run is not a hash. */
const wordCharacter = /[\p{L}\p{N}]/u

/**
 * The opaque hashes in `text` (the hash rule), as `[start, end)` ranges in order: each whole run of `hashMinLength` or
 * more hexadecimal digits, with no letter or digit either side. `textBreaks` breaks nowhere inside one, so a hash that
 * mixes cases (`aAbB…`) is one segment that `isOpaqueHash` recognises, not a camelCase name split at its capitals.
 */
export function hashRuns(text: string): [number, number][] {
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
 * Whether a line may break at an index of `text` as far as its hashes go (`hashRuns`): anywhere but inside one. Ask in
 * increasing order of index, as `textBreaks` lists them: it resumes from the hash it last looked at.
 */
export function outsideHashes(text: string): (index: number) => boolean {
  const runs = hashRuns(text)
  let next = 0
  return index => {
    let run = runs[next]
    while (run && run[1] <= index) {
      next += 1
      run = runs[next]
    }
    return !run || index <= run[0]
  }
}

/** The first break opportunity after `start`, if any. */
function nextBreak(breaks: readonly number[], start: number): number | undefined {
  return breaks.find(at => at > start)
}

/**
 * The line a word longer than a whole line (`room` characters) starts at `start`: cut with an ellipsis where the line
 * ends, or, a hash, at a stable start (`hashShownLength` digits, the hash rule).
 */
export function cutToken(text: string, breaks: readonly number[], start: number, room: number): string {
  const segment = text.slice(start, nextBreak(breaks, start) ?? text.length)
  const shown = isOpaqueHash(segment) ? Math.min(hashShownLength, room - 1) : room - 1
  return `${text.slice(start, start + Math.max(1, shown))}…`
}
