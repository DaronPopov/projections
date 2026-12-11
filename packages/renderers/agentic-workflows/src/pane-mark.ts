// How a side-by-side pane marks a section's entry against the other revision.
import {presenceStatus} from '@githubnext/projections-renderer-kit/policy'
import type {Mark} from './model.js'

/**
 * How a pane marks one of its own entries against the other revision's (`counterpart`, its text there): unmarked when
 * the workflow is on one side only; else added or removed when the other revision lacks it, modified when its text
 * differs, and unchanged otherwise.
 */
export function paneMark(compared: boolean, counterpart: string | undefined, text: string, side: 'before' | 'after'): Mark {
  if (!compared) return 'unchanged'
  const inOther = counterpart !== undefined
  const changed = inOther && counterpart !== text
  return side === 'after' ? presenceStatus(inOther, true, changed) : presenceStatus(true, inOther, changed)
}
