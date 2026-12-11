// What a transition card says changed in its footer, as its diff card does.
import type {StatusPart} from '@githubnext/projections-renderer-kit'
import {unitStatusParts} from './diff.js'
import type {DiDiffUnit} from './diff-model.js'
import {unitFacets} from './facets.js'
import type {DiUnit} from './model.js'
import type {RegistrationRow} from './registrations.js'

/**
 * A transition card's status words, as its diff card's (`unitStatusParts`), from its facets and listed rows; none for a
 * card one revision alone has.
 */
export function transitionStatusParts(
  frame: Pick<DiDiffUnit, 'status' | 'renamed'> & {
    before?: DiUnit | undefined
    after?: DiUnit | undefined
    listing?: {rows: readonly {row: RegistrationRow}[]} | undefined
  },
): StatusPart[] | undefined {
  if (!frame.before || !frame.after) return undefined
  const rows = frame.listing?.rows.map(item => item.row)
  return unitStatusParts({...frame, facets: unitFacets(frame.before, frame.after), dependencies: [], rows})
}
