// The grid's axes: the dimensions that vary in either revision, and where each goes.
import {orderFor, type MatrixData, type Run, type Side} from './model.js'
import {valueText} from './runs.js'
import type {Axis, AxisValue} from './grid.js'
import {presenceStatus, statusOnSide} from '@githubnext/projections-renderer-kit/policy'

/** The two revisions a grid compares (the same one twice when they can't be compared), and the side it draws. */
export interface Pair {
  old: MatrixData
  now: MatrixData
  oldRuns: Run[]
  nowRuns: Run[]
  side: Side
  runner: string | undefined
}

export const gridRuns = (runs: readonly Run[]) => runs.filter(run => !run.added)

/** A dimension's values in one revision as text, with `—` for runs without it (it's new in the other). */
function valuesOf(matrix: MatrixData, runs: readonly Run[], key: string): string[] {
  const declared = (matrix.dimensions.find(item => item.key === key)?.values ?? []).map(valueText)
  const missing = gridRuns(runs).some(run => !(key in run.values))
  return [...new Set([...declared, ...(missing ? ['—'] : [])])]
}

/**
 * The axes: dimensions that vary in either revision, the runner's (else the one with the most values) down the rows, the
 * next across, any more as small multiples. A lone axis that isn't the runner goes across.
 */
export function axes(pair: Pair) {
  const {old, now, oldRuns, nowRuns, side, runner} = pair
  const was = (key: string) => valuesOf(old, oldRuns, key)
  const is = (key: string) => valuesOf(now, nowRuns, key)
  // The diff lays out both revisions' values; a pane only its own, as it would with nothing to compare.
  const mine = (key: string) => {
    if (side === 'diff') return orderFor(was(key), is(key), side)
    return side === 'before' ? was(key) : is(key)
  }
  const keys = orderFor(
    old.dimensions.map(item => item.key),
    now.dimensions.map(item => item.key),
    side,
  ).filter(key => (side === 'diff' ? was(key).length > 1 || is(key).length > 1 : mine(key).length > 1))
  const ranked = keys
    .map((key, order) => ({key, order, size: mine(key).length}))
    // The runner's axis first, then the largest, then in order.
    .toSorted((a, b) => Number(b.key === runner) - Number(a.key === runner) || b.size - a.size || a.order - b.order)
    .map(item => item.key)
  const across = ranked.length === 1 && ranked[0] !== runner
  const [first, second, ...panels] = ranked
  const axisOf = (key: string): Axis => ({
    key,
    runner: key === runner,
    values: orderFor(was(key), is(key), side)
      .map((text): AxisValue => ({text, mark: presenceStatus(was(key).includes(text), is(key).includes(text))}))
      .filter(value => statusOnSide(value.mark, side)),
  })
  const rowKey = across ? undefined : first
  const columnKey = across ? first : second
  return {keys, rowKey, columnKey, panelKeys: panels, axisOf}
}
