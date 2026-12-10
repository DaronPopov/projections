// How the connection rule draws one card's unchanged neighbours (`connectingContext`): each on its own, or with others
// of the same direction and relationship kind, as a group.

/** A card's line as grouping reads it: the card at its other end, and its direction and kind. */
export interface GroupedLine {
  otherCard: string
  direction: 'out' | 'in'
  kind: string
}

/**
 * One card's (`anchor`'s) lines split for `connectingContext`: those drawn on their own (`alone`), where `apart` says so
 * (a shared neighbour's, say) or the neighbour is linked to the card more than one way (two directions or kinds), so it
 * is drawn or counted once; and the rest by direction and kind (`sets`), keyed by the anchor, direction and kind as a
 * JSON array, a group's ID after its prefix.
 */
export function neighbourSets<L extends GroupedLine>(
  anchor: string,
  lines: readonly L[],
  apart: (line: L) => boolean,
): {alone: L[]; sets: Map<string, L[]>} {
  const bucket = (line: L) => JSON.stringify([anchor, line.direction, line.kind])
  const ways = new Map<string, Set<string>>()
  for (const line of lines) {
    const own = ways.get(line.otherCard) ?? new Set<string>()
    ways.set(line.otherCard, own.add(bucket(line)))
  }
  const alone: L[] = []
  const sets = new Map<string, L[]>()
  for (const line of lines) {
    if (apart(line) || (ways.get(line.otherCard)?.size ?? 0) > 1) {
      alone.push(line)
      continue
    }
    const key = bucket(line)
    const set = sets.get(key)
    if (set) set.push(line)
    else sets.set(key, [line])
  }
  return {alone, sets}
}
