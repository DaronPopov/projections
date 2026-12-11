// What a matrix's runs share and what tells them apart: the pieces its grid is built from.
import {compareIds} from '@githubnext/projections-renderer-kit'
import {asText, type JobData, type Mark, type MatrixData, type Run} from './model.js'

/**
 * A value a run reads, as text, which is its identity in the grid: a run without the key reads `—`, and a string that
 * starts like an object is quoted, so it never reads as one.
 */
export function valueText(value: unknown): string {
  if (value === undefined) return '—'
  return typeof value === 'string' && value.startsWith('{') ? JSON.stringify(value) : asText(value)
}

/** The matrix key a job's whole `runs-on` is (`${{ matrix.os }}`), if any. */
export function runnerKey(job: JobData | undefined): string | undefined {
  const [label, ...rest] = job?.runsOn ?? []
  if (label === undefined || rest.length) return undefined
  return /^\$\{\{\s*matrix\.([\w-]+)\s*\}\}$/u.exec(label)?.[1]
}

/** What only a run knows of a matrix: the expression it's built from, if any. */
export function unknownOf(matrix: MatrixData): string | undefined {
  if (matrix.expression !== undefined) return matrix.expression
  const dimension = matrix.dimensions.find(item => item.expression !== undefined)
  if (dimension?.expression !== undefined) return `${dimension.key}: ${dimension.expression}`
  if (matrix.includeExpression !== undefined) return `include: ${matrix.includeExpression}`
  if (matrix.excludeExpression !== undefined) return `exclude: ${matrix.excludeExpression}`
  return matrix.unresolved
}

/** How the runs are scheduled, when it isn't the default: `fail-fast off`, `at most 2 at once`. */
export function policy(matrix: MatrixData | undefined): {key: string; text: string}[] {
  if (!matrix) return []
  const items = []
  if (matrix.failFast === false) items.push({key: 'fail-fast', text: 'fail-fast off'})
  else if (typeof matrix.failFast === 'string') items.push({key: 'fail-fast', text: `fail-fast ${matrix.failFast}`})
  if (matrix.maxParallel !== undefined) items.push({key: 'max-parallel', text: `at most ${asText(matrix.maxParallel)} at once`})
  return items
}

/**
 * The keys that tell a revision's runs apart, as their names do: the matrix values the name spells that vary, then, only
 * if those leave two runs alike, the grid's axes, then the other dimensions, then anything else that varies.
 */
export function telling(matrix: MatrixData, runs: readonly Run[], axes: readonly string[]): string[] {
  const keys = new Set(runs.flatMap(run => Object.keys(run.values)))
  const varies = (key: string) => new Set(runs.map(run => valueText(run.values[key]))).size > 1
  const unique = (chosen: readonly string[]) =>
    new Set(runs.map(run => chosen.map(key => valueText(run.values[key])).join('\u0000'))).size === runs.length
  let chosen = [...new Set(matrix.named)].filter(varies)
  for (const more of [axes, matrix.dimensions.map(item => item.key), [...keys]]) {
    if (chosen.length && unique(chosen)) break
    chosen = [...new Set([...chosen, ...more.filter(varies)])]
  }
  return chosen
}

/** Values every run has, alike. */
export function constants(runs: readonly Run[]): {key: string; text: string}[] {
  const [first] = runs
  if (!first) return []
  const keys = [...new Set(runs.flatMap(run => Object.keys(run.values)))].toSorted()
  return keys
    .filter(key => runs.every(run => key in run.values) && new Set(runs.map(run => valueText(run.values[key]))).size === 1)
    .map(key => ({key, text: valueText(first.values[key])}))
}

const byKey = ([a]: [string, unknown], [b]: [string, unknown]) => compareIds(a, b)

/** What a run is beyond its place in the grid: its name, runner and other values. */
export const signature = (run: Run, axes: readonly string[]) =>
  JSON.stringify([
    run.name ?? null,
    run.runsOn ?? null,
    Object.entries(run.values)
      .filter(([key]) => !axes.includes(key))
      .toSorted(byKey),
  ])

/** Whether a run in both revisions reads differently in them (`signature`); one in only one revision hasn't changed. */
export const runChanged = (was: Run | undefined, is: Run | undefined, axes: readonly string[]): boolean =>
  was !== undefined && is !== undefined && signature(was, axes) !== signature(is, axes)

/** A run outside the grid, by every value it has. */
export const allValues = (run: Run) => JSON.stringify(Object.entries(run.values).toSorted(byKey))

/** A grid's change from the values that place it: removed if one left, added if one arrived. */
export function combine(marks: readonly Mark[]): Mark {
  if (marks.includes('removed')) return 'removed'
  return marks.includes('added') ? 'added' : 'unchanged'
}

/** Runs by key, a key that repeats taking `#2`, `#3`… */
export function index(runs: readonly Run[], keyOf: (run: Run) => string): Map<string, Run> {
  const map = new Map<string, Run>()
  for (const run of runs) {
    let key = keyOf(run)
    for (let n = 2; map.has(key); n++) key = `${keyOf(run)}#${n}`
    map.set(key, run)
  }
  return map
}
