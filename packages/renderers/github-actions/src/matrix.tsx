// A matrix: its run count and policy, the values every run shares, then its runs as a grid (or grids), and any runs
// `include` adds on their own. Dimension names are words, in the muted sans; values are monospace.
import {identifier} from '@githubnext/projections-renderer-sdk/presentation'
import type {Axis, AxisValue, GridCell, MatrixView, Panel} from './grid.js'
import {shownMark, spoken, type Frame} from './values.js'
import {Spelled} from './text.js'

/** A mark as the attribute that colors it, with the kit's change tokens. */
const changeAttribute = (mark: string) => (mark !== 'unchanged' ? {'data-change': mark} : {})

function Header({value, frame, strength}: {value: AxisValue; frame: Frame; strength: number}) {
  const shown = shownMark(value.mark, frame, strength)
  return (
    <span className="gha-axis-value pk-region" {...changeAttribute(shown)}>
      <code {...identifier} className="gha-code pk-label pk-diff-text">
        {shown !== 'unchanged' && <span className="sr-only">{spoken(shown)}</span>}
        {value.text}
      </code>
    </span>
  )
}

/** One run: a quiet cell that says only what its row and column don't, its whole name on hover. */
function Cell({cell, frame, strength}: {cell: GridCell | null; frame: Frame; strength: number}) {
  if (!cell) {
    return (
      <span className="gha-run gha-vacant" title="No run: this combination is excluded">
        <span className="sr-only">No run</span>
      </span>
    )
  }
  const name = cell.name !== undefined ? `${cell.name}${cell.wasName !== undefined ? ` (was ${cell.wasName})` : ''}` : cell.label
  // A run its row and column fully name shows a small mark, drawn as the cell's own background.
  const marked = !cell.label && cell.runner === undefined
  const shown = shownMark(cell.mark, frame, strength)
  return (
    <span className={marked ? 'gha-run gha-run-marked pk-region' : 'gha-run pk-region'} title={name} {...changeAttribute(shown)}>
      {cell.label && (
        <span {...identifier} className="gha-run-label pk-label pk-diff-text">
          <Spelled text={cell.label} />
        </span>
      )}
      {cell.runner !== undefined && (
        <span {...identifier} className="gha-run-runner pk-label">
          <Spelled text={cell.runner} />
        </span>
      )}
      <span className="sr-only">
        {spoken(shown)}
        {name || 'run'}
      </span>
    </span>
  )
}

function Grid({
  panel,
  rows,
  columns,
  frame,
  strength,
}: {
  panel: Panel
  rows?: Axis | undefined
  columns?: Axis | undefined
  frame: Frame
  strength: number
}) {
  const values = new Map(rows?.values.map(value => [value.text, value]))
  const shown = shownMark(panel.mark, frame, strength)
  return (
    <figure className="gha-panel pk-region" {...changeAttribute(shown)}>
      {panel.title.length > 0 && (
        <figcaption className="gha-panel-title">
          {shown !== 'unchanged' && <span className="sr-only">{spoken(shown)}</span>}
          {panel.title.map(item => (
            <span key={item.key}>
              <span className="gha-dimension">{item.key}</span>{' '}
              <code {...identifier} className="gha-code pk-diff-text">
                {item.value.text}
              </code>
            </span>
          ))}
        </figcaption>
      )}
      <table className="gha-grid">
        {/* One axis across: its name over the values; two: both names in the corner (`os × compiler`). */}
        {columns && !rows && <caption className="gha-dimension">{columns.key}</caption>}
        {columns && (
          <thead>
            <tr>
              {rows && (
                <th scope="col" className="gha-dimension">
                  {rows.key} × {columns.key}
                </th>
              )}
              {columns.values.map(value => (
                <th key={value.text} scope="col">
                  <Header value={value} frame={frame} strength={strength} />
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {!columns && rows && (
            <tr>
              <th scope="col" className="gha-dimension">
                {rows.key}
              </th>
            </tr>
          )}
          {panel.rows.map(row => {
            const value = values.get(row.key)
            return (
              <tr key={row.key}>
                {rows && value && (
                  <th scope="row">
                    <Header value={value} frame={frame} strength={strength} />
                  </th>
                )}
                {row.cells.map(item => (
                  <td key={item.key}>
                    <Cell cell={item.cell} frame={frame} strength={strength} />
                  </td>
                ))}
              </tr>
            )
          })}
        </tbody>
      </table>
    </figure>
  )
}

/** A matrix's runs: a grid (or one per combination of its further dimensions), then any runs `include` adds alone. */
export function Runs({
  view,
  frame,
  strength,
  job,
}: {
  view: Extract<MatrixView, {kind: 'grid'}>
  frame: Frame
  strength: number
  job: string
}) {
  if (!view.panels.length && !view.extra.length) return null
  return (
    <section className="gha-matrix" aria-label={`${job} runs`}>
      {view.panels.map(panel => (
        <Grid key={panel.key} panel={panel} rows={view.rows} columns={view.columns} frame={frame} strength={strength} />
      ))}
      {view.extra.length > 0 && (
        <div className="gha-extra">
          {view.panels.length > 0 && <span className="gha-dimension">Added by include</span>}
          <ul className="gha-runs">
            {view.extra.map(cell => (
              <li key={cell.key}>
                <Cell cell={cell} frame={frame} strength={strength} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
