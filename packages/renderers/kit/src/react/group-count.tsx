// A group header's count of what it lists, counted from the entries its rows are drawn from (`Group`'s `count`).
import {countedAttribute, countLabelAttribute, countSourceAttribute, countTotalAttribute} from '../counts.js'
import {listedCount, type Folded} from '../scope.js'

/** What a group's header counts (`GroupProps.count`): the entries its rows are drawn from, and how to word the count. */
export interface GroupCount {
  /** The folded list the group draws its rows from (`foldList`, `useFolds`), or the items it draws, one row each. */
  entries: readonly Folded<unknown>[]
  /**
   * For a list cut short (a limit draws only some of it), the row IDs of every item it is cut from: the header then
   * reads `500 of 600`, the rows it lists of how many there are. Leave it out for a list drawn whole.
   */
  source?: readonly string[] | undefined
  /** The noun after the count, for the total (`1 workflow`, `6 workflows`, `500 of 600 workflows`); none for the count alone. */
  noun?: ((count: number) => string | undefined) | undefined
  /** The locale the count's digits are written in. */
  locale?: string | undefined
}

/**
 * The counted group's markers for the `header-counts` check: what its header counts (`data-projections-count`) and,
 * for a list cut short, how many items it is cut from and which (`data-projections-count-total`, `-source`).
 */
export function groupCountAttributes(count: GroupCount | undefined): Record<string, string> {
  if (!count) return {}
  return {
    [countedAttribute]: String(listedCount(count.entries)),
    ...(count.source ? {[countTotalAttribute]: String(count.source.length), [countSourceAttribute]: JSON.stringify(count.source)} : {}),
  }
}

/** The count in a group's header, muted after its title: `6`, `6 workflows`, or for a list cut short `500 of 600`. */
export function GroupCountLabel({count}: {count: GroupCount | undefined}) {
  if (!count) return null
  const listed = listedCount(count.entries)
  const total = count.source?.length
  const cut = total !== undefined && total > listed
  const number = cut
    ? `${listed.toLocaleString(count.locale)} of ${total.toLocaleString(count.locale)}`
    : listed.toLocaleString(count.locale)
  const noun = count.noun?.(cut ? total : listed)
  return (
    <span className="pk-group-meta pk-label" {...{[countLabelAttribute]: ''}}>
      {noun ? `${number} ${noun}` : number}
    </span>
  )
}
