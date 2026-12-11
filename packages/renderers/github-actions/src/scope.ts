// What the Changes scope leaves out of a shown job: the needs it draws no card for.
import type {ScopeView} from '@githubnext/projections-renderer-kit'
import type {Side} from './model.js'

/** The relationship from a job a job needs to the job that needs it (`needs:`), as the extractor writes it. */
const needKind = 'precedes'

/**
 * How many of each shown job's needs the Changes scope leaves out, by the job's row ID: the jobs it waits on that the
 * view lays out no card for (`shown`, the rows of the model it draws). A job whose needs are all drawn is left out. A side counts its own revision's needs; the
 * diff, either revision's. Empty without a scope (All draws every job), so a card says it only where jobs are hidden:
 * an alls-green job that needs ten others reads `+ 9 more needs, jobs not shown` beside the one change that touches it.
 */
export function hiddenNeeds(scope: ScopeView | undefined, shown: ReadonlySet<string>, side: Side): Map<string, number> {
  const counts = new Map<string, number>()
  if (!scope) return counts
  const {all} = scope
  const sides = side === 'diff' ? (['before', 'after'] as const) : [side]
  for (const row of all.relationships) {
    const ends = sides.flatMap(which => {
      const need = row[which]
      if (need?.kind !== needKind) return []
      const from = all.entityRow[which].get(need.from),
        to = all.entityRow[which].get(need.to)
      return from !== undefined && to !== undefined ? [{from, to}] : []
    })
    // Counted once for its job, whichever revision it is read from.
    const job = ends.find(({from, to}) => shown.has(to) && !shown.has(from))?.to
    if (job !== undefined) counts.set(job, (counts.get(job) ?? 0) + 1)
  }
  return counts
}
