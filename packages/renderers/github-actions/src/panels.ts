// The grids a matrix's runs are drawn in: one per combination of its further dimensions' values that a run has, each a
// row per row value and a cell per column value, never more cells than a card can hold.
import type {Entry, JobData, MatrixData, Run} from './model.js'
import {combine, index, unknownOf, valueText} from './runs.js'
import {gridRuns, type axes, type Pair} from './axes.js'
import type {Axis, AxisValue, GridCell, MatrixView, Panel} from './grid.js'

/** The most cells a matrix draws as grids; past it, its runs are listed (a matrix has at most 256 runs a revision). */
const cellLimit = 1024

type CellOf = (key: string, was: Run | undefined, is: Run | undefined, onGrid?: boolean) => GridCell | null

/** One grid per combination of the small multiples' values, each with a row per row value and a cell per column. */
export function grids(
  pair: Pair,
  plan: ReturnType<typeof axes>,
  cellOf: CellOf,
): {rows?: Axis; columns?: Axis; panels: Panel[]} | undefined {
  const {keys, rowKey, columnKey, panelKeys, axisOf} = plan
  const placedKey = (run: Run) => keys.map(key => `${key}=${valueText(run.values[key])}`).join('\u0000')
  // Two runs at one place (a repeated value, or 20 and '20') can't both be cells: list the runs instead.
  const placed = (runs: readonly Run[]) => new Set(gridRuns(runs).map(placedKey)).size === gridRuns(runs).length
  // A pane checks only its own revision: the other's runs, placed by this pane's axes, only mark what changed.
  if ((pair.side !== 'after' && !placed(pair.oldRuns)) || (pair.side !== 'before' && !placed(pair.nowRuns))) return undefined
  const oldGrid = index(gridRuns(pair.oldRuns), placedKey),
    nowGrid = index(gridRuns(pair.nowRuns), placedKey)
  const rows = rowKey !== undefined ? axisOf(rowKey) : undefined
  const columns = columnKey !== undefined ? axisOf(columnKey) : undefined
  // One grid per combination of the further dimensions' values that some run has, in their axes' order: never their
  // whole product, which a renamed dimension could make vast.
  const panelAxes = panelKeys.map(axisOf)
  const shownRuns = [...(pair.side === 'after' ? [] : gridRuns(pair.oldRuns)), ...(pair.side === 'before' ? [] : gridRuns(pair.nowRuns))]
  const seen = new Map<string, {key: string; value: AxisValue}[]>()
  for (const run of shownRuns) {
    const title = panelAxes.flatMap(axis => {
      const value = axis.values.find(item => item.text === valueText(run.values[axis.key]))
      return value ? [{key: axis.key, value}] : []
    })
    if (title.length !== panelAxes.length) continue
    seen.set(title.map(item => `${item.key}=${item.value.text}`).join('\u0000'), title)
  }
  const rank = (title: readonly {key: string; value: AxisValue}[]) =>
    title.map((item, at) => panelAxes[at]?.values.indexOf(item.value) ?? 0)
  const combos = [...seen.values()].toSorted((a, b) => {
    const [x, y] = [rank(a), rank(b)]
    const at = x.findIndex((value, place) => value !== y[place])
    return at < 0 ? 0 : (x[at] ?? 0) - (y[at] ?? 0)
  })
  // Counted before any cell is built: past the limit, the runs are listed instead.
  if ((rows?.values.length ?? 1) * (columns?.values.length ?? 1) * combos.length > cellLimit) return undefined
  const lines = <T>(axis: Axis | undefined, fallback: T) => axis?.values ?? [fallback]
  const drawn = combos.flatMap((title): Panel[] => {
    const at = (row: AxisValue | undefined, column: AxisValue | undefined) => {
      const values = new Map(title.map(item => [item.key, item.value.text]))
      if (rowKey !== undefined && row) values.set(rowKey, row.text)
      if (columnKey !== undefined && column) values.set(columnKey, column.text)
      return keys.map(name => `${name}=${values.get(name) ?? '—'}`).join('\u0000')
    }
    const grid = lines(rows, undefined).map(row => ({
      key: row?.text ?? '',
      cells: lines(columns, undefined).map(column => {
        const key = at(row, column)
        return {key: column?.text ?? '', cell: cellOf(key, oldGrid.get(key), nowGrid.get(key))}
      }),
    }))
    if (grid.every(row => row.cells.every(item => item.cell === null))) return []
    const key = title.map(item => `${item.key}=${item.value.text}`).join('\u0000')
    return [{key, title, mark: combine(title.map(item => item.value.mark)), rows: grid}]
  })
  return {...(rows ? {rows} : {}), ...(columns ? {columns} : {}), panels: drawn}
}

/**
 * A matrix that isn't laid out: one only a run knows (each revision's expression kept as written, so a change reads
 * old → new), or one too large to expand. Undefined for one whose runs are known.
 */
export function notExpanded(shown: MatrixData, before: JobData, after: JobData, policies: Entry[]): MatrixView | undefined {
  const expression = unknownOf(shown)
  if (expression !== undefined) {
    const was = before.matrix && unknownOf(before.matrix),
      is = after.matrix && unknownOf(after.matrix)
    return {
      kind: 'unknown',
      expression,
      policy: policies,
      ...(was !== undefined ? {before: was} : {}),
      ...(is !== undefined ? {after: is} : {}),
    }
  }
  if (shown.exceeds === undefined && shown.runs) return undefined
  const dimensions = shown.dimensions.map(item => ({
    key: item.key,
    text: `${item.key} × ${item.values?.length ?? 0}`,
    mark: 'unchanged' as const,
  }))
  return {kind: 'exceeds', limit: shown.exceeds ?? 256, dimensions, policy: policies}
}
