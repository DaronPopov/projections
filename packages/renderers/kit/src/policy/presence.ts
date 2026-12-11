// An item's change status from which revisions it is in: the kit's one presence rule, for its own models and every
// renderer. A drawing policy, so it lives in the kit; the SDK, which the kit builds on, can't import it.

/** A presence's change status: an item's status from the revisions it is in. */
export type PresenceStatus = 'added' | 'removed' | 'modified' | 'unchanged'

/**
 * An item's change status from whether it is in the earlier revision (`was`) and the later one (`now`): in both, it is
 * unchanged, or `modified` when its content changed; only in the earlier, removed; only in the later, added. One in
 * neither (on a stage between them only) is unchanged.
 */
export function presenceStatus(was: boolean, now: boolean, modified = false): PresenceStatus {
  if (was && now) return modified ? 'modified' : 'unchanged'
  if (was) return 'removed'
  if (now) return 'added'
  return 'unchanged'
}

/**
 * How present an item is at this local progress, from the revisions it is in: in both, wholly; only in the earlier,
 * fading out; only in the later (or neither), fading in.
 */
export function presenceOpacity(inBefore: boolean, inAfter: boolean, local: number): number {
  if (inBefore && inAfter) return 1
  if (inBefore) return 1 - local
  return local
}
