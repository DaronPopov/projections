// A section header's count of the declarations it lists.
import type {Entity} from '@githubnext/projections-schemas'
import type {EntityChange} from '@githubnext/projections-renderer-sdk/presentation'
import {listedCount, type Folded} from '@githubnext/projections-renderer-kit'
import type {GroupCount} from '@githubnext/projections-renderer-kit/react'

/**
 * A section header's count (kit `Group` `count`): the rows it lists, folded or not, with the definition's noun for them
 * when it has one (the section's title already says the rest); and past the limit, of every row the section holds
 * (`500 of 600`).
 */
export function sectionCount(
  entries: readonly Folded<EntityChange<Entity>>[],
  held: readonly EntityChange<Entity>[],
  locale: string | undefined,
  noun: (items: readonly EntityChange<Entity>[], count: number) => string,
): GroupCount {
  const listed = entries.flatMap(entry => {
    if (entry.type === 'item') return [entry.item]
    return entry.open ? [] : entry.items
  })
  const cut = listedCount(entries) < held.length
  return {
    entries,
    ...(cut ? {source: held.map(row => row.id)} : {}),
    locale,
    noun: counted => {
      const named = noun(cut ? held : listed, counted)
      return /^declarations?$/u.test(named) ? undefined : named
    },
  }
}
