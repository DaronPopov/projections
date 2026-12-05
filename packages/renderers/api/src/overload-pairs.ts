// Overloads removed and added between two that stayed, paired into changed overloads when they are alike.
import type {OverloadChange} from './overloads.js'
import {tokenize, tokenSegments} from './tokens.js'

/** Least share of tokens two overloads have in common to be one overload changed, rather than one removed and one added. */
const overloadLikeness = 0.5

/** Removed and added overloads between two anchors, paired when alike (see `overloadChanges`), in order. */
export function pairOverloads(removed: readonly string[], added: readonly string[]): OverloadChange[] {
  const addedCounts = added.map(tokenCounts)
  const candidates = removed
    .flatMap((text, r) => {
      const counts = tokenCounts(text)
      return addedCounts.map((other, s) => ({r, s, likeness: likeness(counts, other)}))
    })
    .filter(pair => pair.likeness >= overloadLikeness)
    .toSorted((x, y) => y.likeness - x.likeness || x.r - y.r || x.s - y.s)
  const pairs: {r: number; s: number}[] = []
  for (const pair of candidates) {
    if (pairs.every(other => other.r !== pair.r && other.s !== pair.s && other.r < pair.r === other.s < pair.s)) pairs.push(pair)
  }
  pairs.sort((x, y) => x.r - y.r)
  const changes: OverloadChange[] = []
  let r = 0,
    s = 0
  for (const pair of [...pairs, {r: removed.length, s: added.length}]) {
    changes.push(
      ...removed.slice(r, pair.r).map(text => ({kind: 'removed' as const, text})),
      ...added.slice(s, pair.s).map(text => ({kind: 'added' as const, text})),
    )
    const [was, now] = [removed[pair.r], added[pair.s]]
    if (was !== undefined && now !== undefined) changes.push({kind: 'changed', before: was, after: now, segments: tokenSegments(was, now)})
    ;[r, s] = [pair.r + 1, pair.s + 1]
  }
  return changes
}

function tokenCounts(text: string): Map<string, number> {
  const counts = new Map<string, number>()
  for (const token of tokenize(text)) {
    if (token.trim()) counts.set(token, (counts.get(token) ?? 0) + 1)
  }
  return counts
}

/** The share of two token multisets they have in common (Dice's coefficient). */
function likeness(a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): number {
  let shared = 0,
    total = 0
  for (const [token, count] of a) {
    shared += Math.min(count, b.get(token) ?? 0)
    total += count
  }
  for (const count of b.values()) total += count
  return total ? (2 * shared) / total : 1
}
