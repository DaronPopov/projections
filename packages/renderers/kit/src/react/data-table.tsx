import {useCallback, useMemo, type ReactNode} from 'react'
import type {ControlValue} from '@githubnext/projections-renderer-sdk/protocol'
import {groupRows, isSortable, nextSort, sortTableRows, type SortableColumn, type TableRow, type TableSort} from '../table.js'
import {foldList, keptBeyondScope, type ChangesScope, type Folded} from '../scope.js'
import {useScopeKept} from './shell/scope.js'
import {tableSortOf, tableSortValue} from '../table-controls.js'
import {Row} from './data-table-row.js'
import {absentAt, groupPresence, rowPresence} from './data-table-presence.js'
import {Fold, useFoldState} from './fold.js'
import {useSelectable} from './shell/frame.js'
import {useDrawnItem, useDrawnPart} from './drawn-report.js'
import {nothingDrawn} from '../drawn.js'
import {unitProgress} from '../motion.js'
import {stepProgress, type ScheduledStep} from '../timeline.js'
import type {Tone} from '../tone.js'
import {surfaceMark} from '../surfaces.js'

/** One column of a `DataTable`: its heading, what its cells show and how it sorts. */
export interface DataTableColumn<T> extends SortableColumn<T> {
  /** A cell's content for one version of a row; the formatted `value` by default. */
  render?: (item: T) => ReactNode
  /**
   * Whether the cell changed between a row's two versions: drawn as a value change (was, now) in the diff and tinted
   * in the progress modes. By default, whether `value` differs.
   */
  changed?: (before: T, after: T) => boolean
  /**
   * `code` for identifiers and other symbols (names, paths, versions), in the monospace font; `text` (default) for words.
   * A function chooses it per row, for a column whose rows hold code in some and words in others.
   */
  font?: 'text' | 'code' | ((item: T) => 'text' | 'code')
  /** The cells' alignment: `end` for numbers (the default for a numeric `sort`), else `start`. */
  align?: 'start' | 'end'
  /**
   * `fill` takes the width the table has to spare (the first column's default); `fit` (the others') fits the content,
   * up to `--pk-table-fit-max` (24rem), past which its cells wrap between their words. Where the frame has less room, a
   * `fit` column of words or code narrows further, down to its longest word, so the table stays within its frame; a
   * numeric one (`align: 'end'`) never wraps, and only what can't narrow scrolls sideways. When every column fits, the
   * spare width is left blank before the Change column (`tableTracks`), so the table still fills its frame.
   */
  width?: 'fill' | 'fit'
  /**
   * Content that wraps within the column rather than widening the table: a list of values (`ValueList`), a passage. The
   * column takes the width the table has to spare, at least `--pk-table-wrap-min` (12rem), and its cells wrap there;
   * their content doesn't widen it (table.css), so the columns after it stay in view. Its `width` doesn't apply, and
   * the other `fill` columns fit their content instead (`wrapsTable`), as `fit` ones do.
   */
  wrap?: boolean
}

/** Props of `DataTable`. */
export interface DataTableProps<T> {
  /** The table's accessible name, such as what its rows are. */
  label: string
  /** The columns, in order; the first is the row's heading, frozen when the table scrolls sideways. */
  columns: readonly DataTableColumn<T>[]
  /** The rows, in their own order (kept while unsorted): the kit's model rows (`model.entities`) or rows like them. */
  rows: readonly TableRow<T>[]
  /** A comparison: a status column says each row's change in words. */
  comparing?: boolean
  /** Diff mode: both versions at once, changed values as was/now pills and added and removed rows marked. */
  diff?: boolean
  /** The frame's progress, 0 (Before) to 1 (After), outside diff mode: each row shows the version it has reached. */
  progress?: number
  /** A row's progress through its own step (a staged timeline's `local`), for rows that change at different times. */
  rowProgress?: (row: TableRow<T>) => number
  /** A row's change emphasis (`RendererProps.emphasis`): 0 at both endpoints and before its step. */
  emphasis?: (row: TableRow<T>) => number
  /**
   * A row's tone (`Tone`), from the version it shows: `quiet` mutes a lesser row's text, `flag` sets a flagged row's
   * text semibold. A changed cell's value change keeps its own colors.
   */
  tone?: (item: T) => Tone
  /** The host's selection (`RendererProps.selectedId`). */
  selectedId?: string | null
  /** Selects a row (`RendererProps.onSelect`), when its heading is activated. */
  onSelect?: (id: string) => void
  /** The sort; the rows' own order when `null` or absent. */
  sort?: TableSort
  /** Changed rows before the rest. */
  changesFirst?: boolean
  /** A heading was activated: the sort it asks for. Without it, headings don't sort. */
  onSortChange?: (sort: Exclude<TableSort, null>) => void
  /** BCP 47 locale for numbers and comparing strings (`RendererProps.locale`). */
  locale?: string
  /** Keep the first column in view when the table scrolls sideways; on by default. */
  frozen?: boolean
  /**
   * The Changes scope (`RendererProps.scope`): each run of rows it doesn't show, in the sorted order, folds into one row
   * that opens in place.
   */
  scope?: ChangesScope | undefined
  /** The rows' plural noun, for a fold's words ("12 unchanged languages"); `rows` by default. */
  noun?: string
  /**
   * The group a row belongs to (the grant a clause is part of): its `key`, and the `label` its heading row says once,
   * across the table, above its rows, so the rows don't repeat it in a column. Groups keep the order of their first rows
   * in `rows`; a sort orders the rows within each group, and the Changes scope folds each group's rows it doesn't show
   * on their own. A group's heading stays neutral: what changed in it is marked on its rows. Rows of no group
   * (`undefined`) come first, under no heading.
   */
  group?: (row: TableRow<T>) => TableRowGroup | undefined
}

/** A row's group in a `DataTable` (`group`). */
export interface TableRowGroup {
  /** Stable within the table: the rows with one key are one group. */
  key: string
  /** The group's heading, in words or code. */
  label: ReactNode
}

/** One entry of a grouped table: a group's heading, or one of its rows or folds (`Folded`). */
type TableEntry<T> = Folded<TableRow<T>> | {type: 'group'; key: string; label: ReactNode; rows: readonly TableRow<T>[]}

/**
 * The table's entries: its rows, each run the Changes scope doesn't show folded (`foldList`); with `group`, each
 * group's heading then its rows, folded within the group (`groupRows`).
 */
function tableEntries<T>(
  rows: readonly TableRow<T>[],
  group: DataTableProps<T>['group'],
  shown: ReadonlySet<string> | undefined,
  folds: ReadonlySet<string>,
): TableEntry<T>[] {
  const fold = (part: readonly TableRow<T>[]) => foldList(part, row => row.id, shown, folds)
  if (!group) return fold(rows)
  const labels = new Map<string, ReactNode>()
  const keyOf = (row: TableRow<T>) => {
    const found = group(row)
    if (found && !labels.has(found.key)) labels.set(found.key, found.label)
    return found?.key
  }
  return groupRows(rows, keyOf).flatMap(({key, rows: part}): TableEntry<T>[] =>
    key === undefined ? fold(part) : [{type: 'group', key, label: labels.get(key), rows: part}, ...fold(part)],
  )
}

/**
 * An entry's React key: rows, folds and group headings each in their own namespace, so no row's ID (`group:merge`) can
 * be another entry's key.
 */
const entryKeys: Record<TableEntry<unknown>['type'], (key: string) => string> = {
  item: id => `row:${id}`,
  fold: key => `fold:${key}`,
  group: key => `group:${key}`,
}

/** The table's columns as assistive technology counts them: its own, and the Change column while comparing. */
const columnCount = (columns: readonly unknown[], comparing: boolean) => columns.length + Number(comparing)

/**
 * The widest a fitted column grows before its cells wrap between their words (`--pk-table-fit-max`, table.css): a long
 * cell (a list of a dozen middleware) takes more lines rather than pushing the columns after it, the Change column
 * among them, out of the frame.
 */
const longestCell = 'var(--pk-table-fit-max)'

/** The least width a column whose content wraps keeps (`--pk-table-wrap-min`, table.css), however narrow the frame. */
const wrapMinimum = 'var(--pk-table-wrap-min)'

/** Whether a table has a column whose content wraps within it (`DataTableColumn.wrap`), which takes the spare width. */
export const wrapsTable = <T,>(columns: readonly DataTableColumn<T>[]) => columns.some(column => column.wrap === true)

/**
 * How wide a column is: `wrap` for one whose content wraps; else `fill` for the first column, `fit` for the others,
 * unless it says, but only `fit` beside a column that wraps, which takes the spare width itself.
 */
function widthOf<T>(column: DataTableColumn<T>, index: number, wraps: boolean): 'fill' | 'fit' | 'wrap' {
  if (column.wrap === true) return 'wrap'
  if (wraps) return 'fit'
  return column.width ?? (index === 0 ? 'fill' : 'fit')
}

/** The grid track of each width: fill the spare width; fit the content, up to `longestCell`; or wrap in the spare width. */
const tracks: Record<'fill' | 'fit' | 'wrap', string> = {
  fill: 'minmax(max-content, 1fr)',
  fit: `fit-content(${longestCell})`,
  wrap: `minmax(${wrapMinimum}, 1fr)`,
}

/**
 * The table's grid tracks: a track per column, then, in a comparison, the Change column's. The table always fills its
 * frame, so its rows, their lines and the frame's edges end at the frame's right edge: a `fill` or `wrap` column takes
 * the width to spare, and when every column fits, an empty track takes it, before the Change column,
 * which stays at the right edge (table.css).
 */
export function tableTracks<T>(columns: readonly DataTableColumn<T>[], comparing: boolean): string {
  const wraps = wrapsTable(columns)
  const widths = columns.map((column, index) => widthOf(column, index, wraps))
  const spare = widths.some(width => width !== 'fit') ? [] : ['minmax(0, 1fr)']
  return [...widths.map(width => tracks[width]), ...spare, ...(comparing ? ['max-content'] : [])].join(' ')
}

/** The sort mark after a sortable heading: both ways unsorted, else the direction, in a box that never changes size. */
function SortMark({direction}: {direction: 'ascending' | 'descending' | undefined}) {
  return (
    <svg className="pk-table-sort-mark" viewBox="0 0 8 12" aria-hidden="true" data-direction={direction ?? 'none'}>
      {direction !== 'descending' && <path d="M1 5 4 2l3 3" />}
      {direction !== 'ascending' && <path d="M1 7l3 3 3-3" />}
    </svg>
  )
}

/**
 * A data table: a row per item and a column per property, the first column frozen when it scrolls sideways, every
 * heading a button that sorts by its column. In a comparison each row keeps one place for the whole transition
 * (sorted by After's version, Before's for a removed row), a status column says its change in words, and changed cells
 * are value changes: was and now pills in the diff, tinted by emphasis in the progress modes. An added or removed row
 * is marked as a whole; a row around changed cells stays neutral. Every boundary is one line, which takes the change's
 * hue when the row on either side of it is changed. Rows are selectable units (`data-entity-id`). Pass the sort and
 * `onSortChange` from `useTableProps` to keep it in the host's controls (`tableSortControls`), or leave them out for a
 * table that doesn't sort.
 */
export function DataTable<T>({
  label,
  columns,
  rows,
  comparing = false,
  diff = false,
  progress = 1,
  rowProgress,
  emphasis,
  tone,
  selectedId = null,
  onSelect,
  sort = null,
  changesFirst = false,
  onSortChange,
  locale,
  frozen = true,
  scope,
  noun = 'rows',
  group,
}: DataTableProps<T>) {
  // The table reports a picture of nothing as its baseline, so an empty table says what it draws; its rows and folds
  // report themselves.
  useDrawnPart(nothingDrawn)
  // Where nothing can be selected, row headings are text, not buttons; sorting stays.
  const selectable = useSelectable()
  const ordered = useMemo(
    () => sortTableRows(rows, columns, sort, {changesFirst: comparing && changesFirst, locale}),
    [rows, columns, sort, comparing, changesFirst, locale],
  )
  const {folds, expand, collapse} = useFoldState(scope)
  const entries = useMemo(() => tableEntries(ordered, group, scope?.shown, folds), [ordered, group, scope, folds])
  // A lone row kept between two shown ones is drawn, so the host doesn't count it hidden.
  const kept = useMemo(() => {
    if (!scope) return []
    const listed = entries.filter((entry): entry is Folded<TableRow<T>> => entry.type !== 'group')
    return keptBeyondScope(listed, row => row.id, scope.shown)
  }, [entries, scope])
  useScopeKept(scope, kept)
  const template = tableTracks(columns, comparing)
  const sorted = sort && columns.some(column => column.id === sort.column && isSortable(column)) ? sort : null
  return (
    <div className="pk-table-frame">
      <div className="pk-table-scroll">
        <div
          role="table"
          aria-label={label}
          className="pk-table"
          {...surfaceMark('table')}
          data-frozen={frozen ? '' : undefined}
          style={{gridTemplateColumns: template}}
        >
          <div role="row" className="pk-table-row pk-table-head">
            {columns.map(column => {
              const direction = sorted?.column === column.id ? sorted.direction : undefined
              const align = column.align ?? (column.sort === 'number' ? 'end' : 'start')
              return (
                <div
                  key={column.id}
                  role="columnheader"
                  className="pk-table-cell pk-table-heading"
                  data-align={align}
                  aria-sort={direction}
                >
                  {onSortChange && isSortable(column) ? (
                    <button type="button" className="pk-table-sort" onClick={() => onSortChange(nextSort(sorted, column))}>
                      <span className="pk-table-text">{column.label}</span>
                      <SortMark direction={direction} />
                    </button>
                  ) : (
                    <span className="pk-table-text">{column.label}</span>
                  )}
                </div>
              )
            })}
            {comparing && (
              <div role="columnheader" className="pk-table-cell pk-table-heading pk-table-status">
                <span className="pk-table-text">Change</span>
              </div>
            )}
          </div>
          {entries.map(entry => {
            if (entry.type === 'group') {
              const presence = groupPresence(entry.rows, row => rowPresence(row, rowProgress ? rowProgress(row) : progress, diff))
              return (
                <GroupHeading
                  key={entryKeys.group(entry.key)}
                  label={entry.label}
                  span={columnCount(columns, comparing)}
                  presence={presence}
                />
              )
            }
            if (entry.type === 'fold') {
              return (
                <div key={entryKeys.fold(entry.key)} role="row" className="pk-table-row pk-table-fold">
                  <div role="cell" className="pk-table-fold-cell">
                    <Fold
                      count={entry.items.length}
                      noun={noun}
                      open={entry.open}
                      onToggle={() => (entry.open ? collapse : expand)(entry.key)}
                    />
                  </div>
                </div>
              )
            }
            return (
              <Row
                key={entryKeys.item(entry.item.id)}
                row={entry.item}
                columns={columns}
                comparing={comparing}
                diff={diff}
                progress={rowProgress ? rowProgress(entry.item) : progress}
                emphasis={emphasis ? emphasis(entry.item) : 0}
                tone={tone}
                selected={selectedId === entry.item.id}
                onSelect={selectable ? onSelect : undefined}
                locale={locale}
              />
            )
          })}
        </div>
      </div>
    </div>
  )
}

/**
 * A group's heading row (`DataTable`'s `group`): one cell across the table, a quiet band that names the group once, its
 * words in view when the table scrolls sideways, and across every column (`span`) for assistive technology too. It is
 * no item and holds no change mark of its own, and is drawn once as a band (`drawn`). It is as present as its most
 * present row (`presence`, `rowPresence`): a group whose rows all enter or all leave fades with them, keeping its slot,
 * and while they are all absent it is too, out of the accessibility tree and not drawn.
 */
function GroupHeading({label, span, presence}: {label: ReactNode; span: number; presence: number}) {
  const absent = absentAt(presence)
  // A band drawn once, which says no change of its own (`drawn`), while any of its rows is drawn.
  useDrawnItem(false, !absent)
  return (
    <div
      role="row"
      className="pk-table-row pk-table-group"
      {...surfaceMark('band')}
      {...(absent ? {inert: true, 'aria-hidden': true} : {})}
      {...(presence < 1 ? {style: {opacity: Math.max(0, presence)}} : {})}
    >
      <div role="rowheader" aria-colspan={span} className="pk-table-group-cell">
        <span className="pk-table-group-label pk-label pk-type-label">{label}</span>
      </div>
    </div>
  )
}

/** What `useTableProps` reads from a kit renderer's props. */
export interface TablePropsSource {
  /** Whether this is a comparison (`RendererProps.comparing`). */
  comparing: boolean
  /** Whether the host shows the comparison in diff mode (`RendererProps.diff`). */
  diff: boolean
  /** The frame's progress, 0 (Before) to 1 (After) (`RendererProps.progress`). */
  progress: number
  /** A row's change emphasis (`RendererProps.emphasis`). */
  emphasis: (row: TableRow<unknown> & {id?: string}) => number
  /** The host's selection (`RendererProps.selectedId`). */
  selectedId: string | null
  /** Selects an item (`RendererProps.onSelect`). */
  onSelect: (id: string | null) => void
  /** BCP 47 locale for numbers and comparing strings (`RendererProps.locale`). */
  locale: string
  /** The declared controls' values, the sort among them (`RendererProps.controls`). */
  controls: Record<string, ControlValue>
  /** Sets a control from the content, as a heading does the sort (`RendererProps.setControl`). */
  setControl: (id: string, value: ControlValue) => void
  /** The Changes scope, which the table folds by (`RendererProps.scope`). */
  scope?: ChangesScope | undefined
  /** The comparison's steps (`RendererProps.schedule`): each row changes in its own. */
  schedule?: readonly ScheduledStep[] | undefined
}

/**
 * A `DataTable`'s props from a kit renderer's (`RendererProps`): the comparison, mode, progress (each row's through its
 * own step of the comparison's `schedule`), emphasis, selection, locale and Changes scope, and the sort held in the controls `tableSortControls` declares under `id` (`sort` by default), which a
 * heading's activation sets through the host, so the host remembers it, shows it in its settings and lets agents read
 * and set it. Spread them: `<DataTable {...useTableProps(props)} label columns rows />`.
 */
export function useTableProps(props: TablePropsSource, id = 'sort') {
  // Parsed once per value, so the table's order isn't sorted again on every frame of a transition.
  const [sortValue, firstValue] = [props.controls[id], props.controls[`${id}ChangesFirst`]]
  const {sort, changesFirst} = useMemo(
    () => tableSortOf({[id]: sortValue, [`${id}ChangesFirst`]: firstValue} as Record<string, ControlValue>, id),
    [id, sortValue, firstValue],
  )
  const {setControl, emphasis, onSelect, schedule, progress} = props
  const onSortChange = useCallback((next: Exclude<TableSort, null>) => setControl(id, tableSortValue(next)), [setControl, id])
  // Each row switches versions in its own step, so nothing changes while the host holds between steps. A row no step
  // changes shows Before until the end and After there, as the revisions are.
  const stepOf = useMemo(() => {
    const steps = new Map<string, ScheduledStep>()
    for (const step of schedule ?? []) for (const changed of [...step.entities, ...step.relationships]) steps.set(changed, step)
    return steps
  }, [schedule])
  const rowProgress = useMemo(() => {
    if (schedule === undefined || schedule.length === 0) return undefined
    const t = unitProgress(progress)
    return (row: TableRow<unknown>) => {
      const step = stepOf.get(row.id)
      if (step) return stepProgress(step, t)
      return t < 1 ? 0 : 1
    }
  }, [schedule, stepOf, progress])
  return {
    ...(rowProgress ? {rowProgress} : {}),
    comparing: props.comparing,
    diff: props.diff,
    progress: props.progress,
    emphasis,
    selectedId: props.selectedId,
    onSelect: onSelect as (id: string) => void,
    locale: props.locale,
    sort,
    changesFirst,
    onSortChange,
    scope: props.scope,
  }
}
