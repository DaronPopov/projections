// What a matrix's grid runs share, and the runs listed beside the grid (an `include`'s) that have a value otherwise.
import {gridRuns} from './axes.js'
import type {Run, Side} from './model.js'
import {valueText} from './runs.js'

/** What each revision's grid runs share (`sharedBy`), which a run off the grid is read against. */
export interface Shared {
  old: readonly {key: string; text: string}[]
  now: readonly {key: string; text: string}[]
}

/**
 * The values a run has unlike those every grid run shares, each with its key: `experimental true`, or
 * `experimental —` for a run without the key at all.
 */
export const unlike = (run: Run, shared: Shared['now']) =>
  shared.flatMap(({key, text}) => (valueText(run.values[key]) !== text ? [`${key} ${valueText(run.values[key])}`] : []))

/**
 * The runs whose shared values are the job's "Every run": the grid's, when there is a grid with runs, so a dimension
 * with one value (`experimental: [false]`) reads as what they share even when an `include` run sets it otherwise (which
 * says so on its own); else every run (a grid `exclude` empties leaves only what `include` adds).
 */
export function sharedBy(runs: readonly Run[], gridded: boolean): readonly Run[] {
  const grid = gridded ? gridRuns(runs) : []
  return grid.length > 0 ? grid : runs
}

/**
 * Whether what the grid's runs share isn't every run's: a run listed beside the grid (an `include`) has a value of its
 * own for one of them, in the revisions the side draws. The shared values are then titled as the grid's.
 */
export function sharedOnlyByGrid(side: Side, listed: {old: readonly Run[]; now: readonly Run[]}, shared: Shared): boolean {
  const differs = (runs: readonly Run[], values: Shared['now']) => runs.some(run => unlike(run, values).length > 0)
  const old = side !== 'after' && differs(listed.old, shared.old)
  const now = side !== 'before' && differs(listed.now, shared.now)
  return old || now
}

/**
 * What a revision's listed runs are read against: what its grid's runs share, when there is a grid with runs; nothing
 * when the listed runs are every run, which share it themselves.
 */
export function apartFrom<T>(runs: readonly Run[], gridded: boolean, shared: (runs: readonly Run[]) => T[]): T[] {
  return gridded && gridRuns(runs).length > 0 ? shared(runs) : []
}
