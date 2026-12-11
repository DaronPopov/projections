// When an Aspire resource applies: the `when …` subtitle the architecture presentation gives its card.
import type {Entity} from '@githubnext/projections-schemas'
import type {EntityChange} from '@githubnext/projections-renderer-sdk/presentation'
import type {ComparisonModel} from '@githubnext/projections-renderer-kit'

/**
 * When an Aspire resource applies: the full condition of the conditional compilation branch that adds it
 * (`data.condition`, `when !UsePostgreSQL && UseSqlServer`), for every conditional resource, since its ID names only
 * its branch's own test (`db [UseSqlServer]`). A resource no undecided branch adds has none.
 */
export function aspireCondition(entity: Entity): string | undefined {
  const condition = entity.data?.condition
  return typeof condition === 'string' && condition.trim() ? `when ${condition}` : undefined
}

/** The data field a modified Aspire card lists first in the diff, so its line limit never hides a condition change. */
export const conditionFields: readonly string[] = ['condition']

/**
 * Whether the diff lists a card's condition change itself: a modified resource whose `data.condition` changed (a
 * sibling branch deleted) shows `condition !UsePostgreSQL && UseSqlServer → UseSqlServer` first among its field changes
 * (`conditionFields`), so a `when …` line would only repeat the After value.
 */
export function conditionListed(row: EntityChange<Entity>): boolean {
  return row.status === 'modified' && row.before?.data?.condition !== row.after?.data?.condition
}

/**
 * Each Aspire card's subtitle (`aspireCondition`), except, in the diff, on a card whose condition change is listed
 * (`conditionListed`). Unchanged, added and removed resources, and those modified otherwise, keep it; outside the diff
 * no field changes are listed, and the subtitle crossfades from the Before condition to the After one.
 */
export function aspireSubtitle(model: ComparisonModel, diff: boolean): (entity: Entity) => string | undefined {
  if (!diff) return aspireCondition
  const listed = new Set(model.entities.filter(conditionListed).map(row => row.id))
  return entity => (listed.has(entity.id) ? undefined : aspireCondition(entity))
}
