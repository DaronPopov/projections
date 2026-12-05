// Signature text as tokens, and two signatures merged run by run along their longest common token subsequence.

/** A run of signature text: in both revisions, or only in the before or after one. */
export interface Segment {
  text: string
  kind: 'same' | 'removed' | 'added'
}

const tokenPattern = /[\p{L}\p{N}_$]+|\s+|[^\p{L}\p{N}_$\s]/gu
/** Above this many token pairs the signatures are compared as wholes. */
const tokenBudget = 250_000

export function tokenize(text: string): string[] {
  return text.match(tokenPattern) ?? []
}

/**
 * Two signatures merged into one sequence of shared, removed and added runs, following their longest common token
 * subsequence; removals come before the additions that replace them. Signatures too long to compare cheaply are one
 * removal and one addition.
 */
export function tokenSegments(before: string, after: string): Segment[] {
  const a = tokenize(before),
    b = tokenize(after)
  const segments: Segment[] = []
  const push = (text: string, kind: Segment['kind']) => {
    const last = segments.at(-1)
    if (last?.kind === kind) last.text += text
    else if (text) segments.push({text, kind})
  }
  if (a.length * b.length > tokenBudget) {
    push(before, 'removed')
    push(after, 'added')
    return segments
  }
  const width = b.length + 1
  const table = new Uint32Array((a.length + 1) * width)
  const longest = (i: number, j: number) => table[i * width + j] ?? 0
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i * width + j] = a[i] === b[j] ? longest(i + 1, j + 1) + 1 : Math.max(longest(i + 1, j), longest(i, j + 1))
    }
  }
  let i = 0,
    j = 0
  while (i < a.length || j < b.length) {
    const [removed, added] = [a[i], b[j]]
    if (removed !== undefined && removed === added) {
      push(removed, 'same')
      i++
      j++
    } else if (removed !== undefined && (added === undefined || longest(i + 1, j) >= longest(i, j + 1))) {
      push(removed, 'removed')
      i++
    } else {
      push(added ?? '', 'added')
      j++
    }
  }
  return segments
}
