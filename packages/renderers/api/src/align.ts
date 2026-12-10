// Two lists' items lined up: the ones both keep unchanged matched first, in order, and only then the rest by position,
// so an item inserted early doesn't pair every later one with its predecessor.

/** One place in two aligned lists: an item of each (one changed, or kept), or of one alone (added or removed), with its index there. */
export interface Aligned<T> {
  before?: {item: T; index: number}
  after?: {item: T; index: number}
}

/**
 * `before` and `after` aligned: each item of `after` matched to the first unmatched item of `before` after the last
 * match that `same` says is the same, then the unmatched items of each paired in order, and the rest alone. In `after`'s
 * order, with the items only `before` has after them.
 */
export function align<T>(before: readonly T[], after: readonly T[], same: (a: T, b: T) => boolean): Aligned<T>[] {
  const matched = new Map<number, {item: T; index: number}>()
  let from = 0
  for (const [to, item] of after.entries()) {
    const start = from
    const index = before.findIndex((candidate, at) => at >= start && same(candidate, item))
    const kept = before[index]
    if (index < 0 || kept === undefined) continue
    matched.set(to, {item: kept, index})
    from = index + 1
  }
  const used = new Set([...matched.values()].map(kept => kept.index))
  const spare = before.flatMap((item, index) => (used.has(index) ? [] : [{item, index}]))
  const aligned: Aligned<T>[] = after.map((item, index) => {
    const previous = matched.get(index) ?? spare.shift()
    return previous ? {before: previous, after: {item, index}} : {after: {item, index}}
  })
  return [...aligned, ...spare.map(previous => ({before: previous}))]
}
