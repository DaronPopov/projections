// A line diff of two declarations' code (the extractor's normalized `text`), for showing what a real edit changed.
import {DIFF_CONTEXT_LINES, DIFF_MAX_CELLS} from './constants.js'

/** One line of a diff: kept as it was, deleted from Before or inserted in After. */
export interface DiffLine {
  kind: 'kept' | 'deleted' | 'inserted'
  text: string
}

/** A diff's lines with long runs of kept lines between changes dropped, each drop marked by a `gap` of how many. */
export type DiffPart = DiffLine | {kind: 'gap'; count: number}

/**
 * The lines that turn `before` into `after`, by longest common subsequence. Too large a pair (more than
 * `DIFF_MAX_CELLS` line pairs to weigh) gives undefined rather than a slow frame.
 */
export function lineDiff(before: string, after: string): DiffLine[] | undefined {
  const a = before ? before.split('\n') : []
  const b = after ? after.split('\n') : []
  if (a.length * b.length > DIFF_MAX_CELLS) return undefined
  // common[i][j]: the longest common subsequence of a[i..] and b[j..].
  const common = Array.from({length: a.length + 1}, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      common[i]![j] = a[i] === b[j] ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!)
    }
  }
  const lines: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      lines.push({kind: 'kept', text: a[i]!})
      i += 1
      j += 1
    } else if (i < a.length && (j === b.length || common[i + 1]![j]! >= common[i]![j + 1]!)) {
      // Deletions before insertions, as a reader expects a replaced line.
      lines.push({kind: 'deleted', text: a[i]!})
      i += 1
    } else {
      lines.push({kind: 'inserted', text: b[j]!})
      j += 1
    }
  }
  return lines
}

/** A diff with only `DIFF_CONTEXT_LINES` kept lines around each change, the rest folded into gaps. */
export function hunks(lines: readonly DiffLine[]): DiffPart[] {
  const near = new Set<number>()
  lines.forEach((line, index) => {
    if (line.kind === 'kept') return
    for (let offset = -DIFF_CONTEXT_LINES; offset <= DIFF_CONTEXT_LINES; offset += 1) near.add(index + offset)
  })
  const parts: DiffPart[] = []
  let skipped = 0
  lines.forEach((line, index) => {
    if (line.kind === 'kept' && !near.has(index)) {
      skipped += 1
      return
    }
    if (skipped) parts.push({kind: 'gap', count: skipped})
    skipped = 0
    parts.push(line)
  })
  if (skipped) parts.push({kind: 'gap', count: skipped})
  return parts
}
