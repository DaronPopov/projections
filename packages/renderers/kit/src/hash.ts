// Opaque hashes (a digest, a commit) as one token, and a word too long for a line cut short.
import {hashMinLength, hashShownLength} from './constants.js'

/** A run of hexadecimal digits as long as a hash, with any separators after it (`…f5d24b,`). */
const hashRun = new RegExp(`^[0-9a-f]{${hashMinLength},}[_./\\-,:\\s]*$`, 'iu')

/**
 * The hash rule: whether a segment of text (`textSegments`) is an opaque hash (a SHA-256 digest, a Git commit), at
 * least `hashMinLength` hexadecimal digits. A hash is one token: it never breaks inside, and takes a line of its own
 * when it doesn't fit after what comes before it; only one too long even for a line of its own is cut, at a stable
 * length (`hashShownLength` digits, its start, which identifies it), not wherever the line ends.
 */
export function isOpaqueHash(segment: string): boolean {
  return hashRun.test(segment.trim())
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
