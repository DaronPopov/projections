// One row of a `DataTable`: a selectable unit, its cells in the version the frame shows (both in the diff), its
// changed cells as value changes and, in a comparison, its change in words.
import type {ReactNode} from 'react'
import {identifier as identifierAttributes} from '@githubnext/projections-renderer-sdk/presentation'
import {shownSide} from '@githubnext/projections-renderer-sdk/crossover'
import {changeMark} from '../diff/model.js'
import {isChanged} from '../emphasis.js'
import {useDrawnItem} from './drawn-report.js'
import {sortedVersion, type TableRow, type TableValue} from '../table.js'
import {toneAttributes, type Tone} from '../tone.js'
import {ChangeStatus} from './components.js'
import type {DataTableColumn} from './data-table.js'
import {codeCell, wrapping} from './data-table-font.js'
import {absentAt, rowPresence} from './data-table-presence.js'
import {CellChange, CellReserve, ValuePill, wrapMark} from './data-table-cell.js'

const join = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(' ')

const shown = (value: ReactNode) => value !== undefined && value !== null && value !== false

/**
 * A cell value in words: numbers in the locale; a missing value stays missing, so a value change shows only the other
 * side. An empty string, as a column gives for a field one version lacks, is missing too.
 */
function formatted(value: TableValue, locale: string | undefined): string | undefined {
  if (value === undefined || value === null || value === '' || (typeof value === 'number' && Number.isNaN(value))) return undefined
  if (typeof value === 'number') return value.toLocaleString(locale)
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  return value
}

export function Row<T>({
  row,
  columns,
  comparing,
  diff,
  progress,
  emphasis,
  tone,
  selected,
  onSelect,
  locale,
}: {
  row: TableRow<T>
  columns: readonly DataTableColumn<T>[]
  comparing: boolean
  diff: boolean
  progress: number
  emphasis: number
  tone: ((item: T) => Tone) | undefined
  selected: boolean
  onSelect: ((id: string) => void) | undefined
  locale: string | undefined
}) {
  const changed = isChanged(row)
  // The diff marks every change, its hue following emphasis; the progress modes mark one only while it is emphasized.
  const marked = changed && (diff || emphasis > 0)
  const side = shownSide(row, progress)
  const item = diff ? sortedVersion(row) : (row[side] ?? sortedVersion(row))
  // An entering or leaving row keeps its slot, fading in or out with its step.
  const presence = rowPresence(row, progress, diff)
  // A row absent from the revision shown (wholly faded out) isn't drawn.
  useDrawnItem(changed, presence > 0)
  const struck = marked && row.status === 'removed'
  const style = {'--emphasis': emphasis, ...(presence < 1 ? {opacity: Math.max(0, presence)} : {})}
  // A row absent from the revision shown keeps its slot but is out of the tab order and the accessibility tree.
  const absent = absentAt(presence)
  return (
    <div
      role="row"
      className={join('pk-table-row', marked && 'pk-region', selected && 'selected')}
      data-entity-id={row.id}
      data-projections-unit=""
      {...(marked ? changeMark(row) : {})}
      {...(absent ? {inert: true, 'aria-hidden': true} : {})}
      style={style}
    >
      {columns.map((column, index) => {
        // A code column's font is the font of the element its text is trimmed to the capitals of (the cell's text, a
        // pill's label), so the capitals it centres are the ones drawn.
        const code = codeCell(column, item)
        const identifier = code ? identifierAttributes : {}
        // A cell's own text is a label, centred on its capitals with whole line heights (table.css); a column's
        // rendered content keeps its own lines, which a label would set with none.
        const textLabel = column.render === undefined
        const read = (version: T) => (column.render ? column.render(version) : formatted(column.value?.(version), locale))
        // Each version in its own tone, so a cell's reserved width holds when the tone changes with the version.
        // Shown as plain text, a pill or a reserve, it wraps as a changed value does (`wrapping`); in the diff,
        // `ValueChange` breaks it itself.
        const toned = (version: T, wraps = false) => {
          const content = wraps ? wrapping(column, read(version)) : read(version)
          const attributes = toneAttributes(tone?.(version))
          return attributes['data-projections-tone'] && shown(content) ? <span {...attributes}>{content}</span> : content
        }
        // A version as a pill in its side's hue, in its own font.
        const pill = (version: T, at: 'before' | 'after', room = false) => (
          <ValuePill at={at} code={codeCell(column, version)} room={room}>
            {toned(version, true)}
          </ValuePill>
        )
        // Only a changed row's cells are changes: an unchanged one may still differ within a volatile value's tolerance.
        const differs =
          changed &&
          row.before !== undefined &&
          row.after !== undefined &&
          (column.changed
            ? column.changed(row.before, row.after)
            : column.value !== undefined && !Object.is(column.value(row.before), column.value(row.after)))
        let content: ReactNode
        if (differs && diff) {
          content = <CellChange row={row} column={column} toned={toned} />
        } else if (differs && emphasis > 0)
        // The version shown, as a pill in its side's hue while the change is emphasized; at the endpoints, plain text
        // exactly as an unchanged cell draws it.
        {
          content = pill(item, side)
        } else {
          content = (
            <span className={join('pk-table-text', textLabel && 'pk-label', struck && 'pk-diff-text')} {...identifier}>
              {toned(item, true)}
            </span>
          )
        }
        // Outside the diff a cell shows one version at a time; the other is laid out under it, unseen, so the column
        // keeps one width for the whole transition and nothing moves when the value switches. Every cell has the same
        // structure, changed or not. Each version is in its own font, and a changed cell also reserves both as the pills
        // emphasis draws them, so a value that wraps keeps the row's height whether or not it is marked.
        if (!diff) {
          const other = (side === 'before' ? row.after : row.before) ?? item
          // A version with no value reserves nothing: an empty label isn't trimmed to capitals it lacks, so it would
          // stand taller than the text and make its row taller, off the whole pixels its pills are centred on.
          const has = (version: T) => {
            const value = read(version)
            return shown(value) && value !== ''
          }
          content = (
            <CellReserve
              shown={content}
              other={has(other) ? toned(other, true) : undefined}
              otherCode={codeCell(column, other)}
              label={textLabel}
              pills={
                differs
                  ? [
                      has(item) ? pill(item, side, true) : undefined,
                      has(other) ? pill(other, side === 'before' ? 'after' : 'before', true) : undefined,
                    ]
                  : undefined
              }
            />
          )
        }
        const align = column.align ?? (column.sort === 'number' ? 'end' : 'start')
        return (
          <div
            key={column.id}
            role={index === 0 ? 'rowheader' : 'cell'}
            className={join('pk-table-cell', index === 0 && 'pk-table-first')}
            data-align={align}
            {...wrapMark(column)}
          >
            {index === 0 && onSelect ? (
              <button type="button" className="pk-table-select" aria-pressed={selected} onClick={() => onSelect(row.id)}>
                {content}
              </button>
            ) : (
              content
            )}
          </div>
        )
      })}
      {comparing && (
        <div role="cell" className="pk-table-cell pk-table-status">
          {/* Centred on whole pixels in a row as tall as its wrapped lines. */}
          <ChangeStatus change={row} emphasis={emphasis} className="pk-pixel-centred" />
        </div>
      )}
    </div>
  )
}
