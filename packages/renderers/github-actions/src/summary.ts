import type {SummaryFactContext, SummaryFactItem, SummaryNouns} from '@githubnext/projections-renderer-kit'
import type {Entity} from '@githubnext/projections-schemas'
import {jobData} from './model.js'

const noun = (singular: string, plural: string) => ({singular, plural})

/** The summary bar's words: jobs and the needs between them. The start card and its arrows are structure. */
export const workflowNouns: SummaryNouns = {
  job: noun('job', 'jobs'),
  trigger: false,
  'relationships:precedes': noun('need', 'needs'),
  'relationships:triggers': false,
}

/** How many runs a revision's jobs start, a matrix job its expanded runs and any other one, when every matrix is known. */
function runs(entities: readonly (Entity | undefined)[]): number | undefined {
  let total = 0
  let matrix = false
  for (const entity of entities) {
    if (entity?.kind !== 'job') continue
    const declared = jobData(entity).matrix
    const expanded = declared?.runs
    // A matrix only a run knows (or too large to expand) starts an unknown number of runs: there is no total.
    if (declared && !expanded) return undefined
    if (expanded) matrix = true
    total += expanded?.length ?? 1
  }
  return matrix ? total : undefined
}

/** The summary bar's facts: how many runs the jobs start, when a matrix makes that more than one per job. */
export function workflowFacts({model}: SummaryFactContext): SummaryFactItem[] {
  const total = runs(model.entities.map(row => row.after))
  if (total === undefined) return []
  const ids = model.entities.filter(row => row.after && jobData(row.after).matrix?.runs).map(row => row.id)
  return [{type: 'fact', id: 'runs', count: total, noun: noun('run', 'runs'), ids}]
}
