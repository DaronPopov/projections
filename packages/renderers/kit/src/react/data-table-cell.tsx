// Parts of a data table's cell outside the diff: a version as a pill, and the versions it reserves room for.
import type {ReactNode} from 'react'
import {identifier as identifierAttributes} from '@githubnext/projections-renderer-sdk/presentation'
import {ValueChange} from './diff-components.js'
import {breakable} from './breakable.js'
import type {DataTableColumn} from './data-table.js'
import {codeCell} from './data-table-font.js'
import type {TableRow} from '../table.js'

/**
 * A version as a pill in its side's hue while its change is emphasized, in its own font; as `room`, the same box
 * unmarked, which a cell reserves unseen.
 */
export function ValuePill({
  at,
  code,
  room = false,
  children,
}: {
  at: 'before' | 'after'
  code: boolean
  room?: boolean
  children: ReactNode
}) {
  const label = (
    <span className="pk-label" {...(code ? identifierAttributes : {})}>
      {children}
    </span>
  )
  if (room) return <span className="pk-table-value pk-table-value-room">{label}</span>
  return (
    <span className="pk-change-pill pk-table-value" data-change={at === 'before' ? 'removed' : 'added'}>
      <span className="sr-only">{at === 'before' ? 'was ' : 'now '}</span>
      {label}
    </span>
  )
}

/**
 * The version shown over the other, unseen, so the column keeps one width for the whole transition and nothing moves
 * when the value switches; and, for a changed cell, both versions as pills (`pills`), unseen, so marking it moves
 * nothing either. It is as tall as its cell, and each version in it is centred on whole pixels (status.css), so its
 * pill lands on them in a row a wrapped cell makes taller.
 */
export function CellReserve({
  shown,
  other,
  otherCode,
  label,
  pills,
}: {
  shown: ReactNode
  other: ReactNode
  otherCode: boolean
  /** Whether the versions are the cell's own text, set as a label as the shown one is. */
  label: boolean
  pills?: readonly [ReactNode, ReactNode] | undefined
}) {
  return (
    <span className="pk-table-reserve">
      {shown}
      <span
        className={label ? 'pk-table-reserve-other pk-label' : 'pk-table-reserve-other'}
        aria-hidden="true"
        {...(otherCode ? identifierAttributes : {})}
      >
        {other}
      </span>
      {pills && (
        <span className="pk-table-reserve-other" aria-hidden="true">
          {pills[0]}
        </span>
      )}
      {pills && (
        <span className="pk-table-reserve-other" aria-hidden="true">
          {pills[1]}
        </span>
      )}
    </span>
  )
}

/** Whether a cell's value draws anything: a missing one (`undefined`, `null`, `false` or empty) doesn't. */
const shown = (value: ReactNode) => value !== undefined && value !== null && value !== false && value !== ''

/**
 * How much of a changed value a cell shows (`ValueChange`'s `limit`): a column whose content wraps within it
 * (`DataTableColumn.wrap`) shows each version whole, as it shows an unchanged value, since it has the lines to; any other
 * cuts a long one at `ValueChange`'s default, the whole value in its tooltip.
 */
export function cellChangeLimit(column: {wrap?: boolean | undefined}): {limit?: false} {
  return column.wrap === true ? {limit: false} : {}
}

/**
 * A changed cell in the diff: its old and new versions, each in its own font (`codeCell`), whole in a wrapping column
 * (`cellChangeLimit`). When both are in one font, the pills' labels take it; when they differ, each version's code is
 * marked on its own. Its pills are centred on whole pixels (`pk-pixel-centred`, status.css), however tall the row.
 */
export function CellChange<T>({row, column, toned}: {row: TableRow<T>; column: DataTableColumn<T>; toned: (version: T) => ReactNode}) {
  if (row.before === undefined || row.after === undefined) return null
  const [codeBefore, codeAfter] = [codeCell(column, row.before), codeCell(column, row.after)]
  const one = codeBefore === codeAfter
  // A code side of its own is marked as code and broken between its words as `ValueChange` breaks its values; a missing
  // side stays missing, so no empty pill is drawn for it.
  const side = (value: ReactNode, code: boolean) =>
    one || !code || !shown(value) ? value : <span {...identifierAttributes}>{breakable(value)}</span>
  return (
    <ValueChange
      layout="inline"
      code={one && codeBefore}
      before={side(toned(row.before), codeBefore)}
      after={side(toned(row.after), codeAfter)}
      {...cellChangeLimit(column)}
      className="pk-pixel-centred"
    />
  )
}

/** A cell's mark when its column's content wraps within it (`DataTableColumn.wrap`): its `data-wrap` (table.css). */
export function wrapMark(column: {wrap?: boolean | undefined}): {'data-wrap'?: ''} {
  return column.wrap === true ? {'data-wrap': ''} : {}
}
