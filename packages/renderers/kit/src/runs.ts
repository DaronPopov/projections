import type {ChangeClassification} from './emphasis.js'

/**
 * Where a row sits in its run of neighbours marked the same way: whether it starts the run (no same-marked row above
 * it) and whether it ends it (none below).
 */
export interface ChangeRun {
  start: boolean
  end: boolean
}

/** Each row's place in its run, from the rows' marks in order (`undefined` for a row that isn't marked). */
export function changeRuns(marks: readonly (string | undefined)[]): ChangeRun[] {
  return marks.map((mark, index) => ({start: marks[index - 1] !== mark, end: marks[index + 1] !== mark}))
}

/** A run's ends as the attributes the kit's run styles read (regions.css); a lone row is a whole run. */
export function runAttributes(run: ChangeRun = {start: true, end: true}): {'data-run-start'?: ''; 'data-run-end'?: ''} {
  return {...(run.start ? {'data-run-start': ''} : {}), ...(run.end ? {'data-run-end': ''} : {})}
}

/** What makes one row of a list a row of a kit change run, or nothing for an unmarked row. */
export interface RegionRunProps {
  className?: 'pk-region pk-region-run'
  'data-change'?: Exclude<ChangeClassification, 'unchanged'>
  'data-run-start'?: ''
  'data-run-end'?: ''
}

/**
 * Marks consecutive changed rows of a list as kit change runs (`pk-region pk-region-run`, regions.css): neighbours
 * marked the same way join into one tinted region with one edge, so two changed rows never draw two lines between
 * them. Pass each row's mark in list order (`undefined` for a row the run skips, such as an unchanged one, or a
 * modified one that marks only its changed values); spread each result on its row, which should meet its neighbours
 * edge to edge and reach its container's sides.
 */
export function regionRuns(marks: readonly (Exclude<ChangeClassification, 'unchanged'> | undefined)[]): RegionRunProps[] {
  const runs = changeRuns(marks)
  return marks.map((mark, index) =>
    mark === undefined ? {} : {className: 'pk-region pk-region-run', 'data-change': mark, ...runAttributes(runs[index])},
  )
}
