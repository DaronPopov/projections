import {useRef} from 'react'
import {changedValueOf, identifier, wrapAttribute} from '@githubnext/projections-renderer-sdk/presentation'
import {describeChange, surfaceMark, textPill, type StatusPart} from '@githubnext/projections-renderer-kit'
import {SvgChangeStatus, useSelectControl} from '@githubnext/projections-renderer-kit/react'
import type {ChangeStatus} from '@githubnext/projections-schemas'
import {activate, LifetimeMark} from './card.js'
import {markVisible, registrationRowMetrics, resolvedNote} from './constants.js'
import type {RowChange} from './registrations.js'
import {halfWidth, monoAdvance, rightX, sansAdvance, textX, type DiSpan} from './geometry.js'
import type {LifetimePattern} from './lifetime-mark.js'
import {LifetimePill, useTextAdvances} from './lifetime-pill.js'
import type {DiRegistration, Lifetime} from './model.js'
import type {RegistrationRowText, RevisionText, TextLine} from './registration-text.js'

/*
 * The rows of a card that lists its registrations (`listsRegistrations`), drawn the same in diff mode and the
 * transition. Each row is a registration: its lifetime mark, its implementation's name, its lifetime pill, the
 * resolved row's note, and its own change: an added row filled green, a removed one red with its name struck, a
 * modified one's lifetime shown old → new in the pill, each with its status icon at the right. The card around them
 * holds changes, so it stays neutral (change colors never nest). The name selects the implementation, the pill the
 * registration, as on a one-registration card.
 */

/** A row as drawn at one moment: its registration, layout and change, and how far it has faded in. */
export interface DrawnRow {
  text: RegistrationRowText
  /** How far down from `text`'s place the row is drawn: a transition row moving to its place in the other revision. */
  dy: number
  /** How visible the rule above the row is (see `DiRowFrame.rule`); fully when absent. */
  rule?: number | undefined
  /** The implementation's name as drawn: one revision's lines, or diff mode's old (struck) then new (see `shownRevisions`). */
  names: readonly Toned<TextLine>[]
  /** What the row's status line says (`rowChangeParts`), and the change it describes; none for an unchanged row. */
  statusParts: readonly StatusPart[]
  statusChange: RowChange
  /**
   * Whether the name is struck through as removed: always in diff mode, and in the transition only while the removal
   * is emphasized, so an endpoint, or a moment before its step, never looks changed.
   */
  struck: boolean
  /** The registration shown: After's once the row's step is half done, else Before's. */
  entry: DiRegistration
  /** The row's change, drawn as its mark (none for `unchanged`, and for a card added or removed whole). */
  status: ChangeStatus
  /**
   * The change mark's strength, the host's emphasis for each of the row's entities: the implementation's (its status
   * line) and the registration's (its pill), each following its own step.
   */
  emphasis: {implementation: number; registration: number}
  opacity: number
  /** The pill's text: one label, or diff mode's old → new. */
  lifetime: readonly DiSpan[]
  /** The other label while a transition crossfades them, and how far it has gone (`local`). */
  crossfade?: {before: string; after: string; local: number} | undefined
  /** How visible the resolved note is: 1 on the resolved row, fading as the resolved row changes. */
  resolved: number
  lifetimeKind: Lifetime
  pattern: LifetimePattern
}

const toneClass = {was: 'di-was', arrow: 'di-arrow', now: 'di-now'} as const
const toneHue = {was: 'removed', now: 'added'} as const
const labelText = (spans: readonly DiSpan[]) => spans.map(span => span.text).join('')
const estimate = (text: string, spans: readonly DiSpan[]) =>
  labelText(spans) === text
    ? spans.reduce((sum, span) => sum + span.text.length * (span.code ? monoAdvance : sansAdvance), 0)
    : text.length * sansAdvance

/** A change mark's strength as the kit's change rules read it (`--emphasis`). */
export function emphasisStyle(emphasis: number) {
  return {'--emphasis': emphasis} as Record<string, number>
}

/** Lines of one revision's value, drawn in a tone when both revisions are shown: Before's struck, After's new. */
export interface Toned<L> {
  lines: readonly L[]
  tone?: 'was' | 'now' | undefined
}

/**
 * The lines of a value to draw (see `RevisionText`): diff mode's (`both`) Before's struck through above After's when they
 * differ, or one revision's in the transition, Before's falling back to After's when it is the same.
 */
export function shownRevisions<L>(text: RevisionText<L>, show: 'both' | 'before' | 'after'): Toned<L>[] {
  if (!text.before) return [{lines: text.after}]
  if (show === 'both') {
    return [
      {lines: text.before, tone: 'was'},
      {lines: text.after, tone: 'now'},
    ]
  }
  return [{lines: show === 'before' ? text.before : text.after}]
}

/** The attributes of a line of a value drawn in a tone (`Toned`): its class and its change's hue, for the parts it shows. */
export function toneAttributes(tone: Toned<unknown>['tone'], owners: readonly string[]) {
  if (!tone) return {}
  return {className: toneClass[tone], 'data-change-hue': toneHue[tone], ...changedValueOf(owners)}
}

/** Every row of a card, under its service's part; `top` is the card's top, from its centre. */
export function RegistrationRows({
  rows,
  service,
  top,
  clipId,
  tintInset,
  selectedId,
  onSelect,
}: {
  rows: readonly DrawnRow[]
  /** The service's shown type, for the rows' accessible names. */
  service: string
  top: number
  clipId: string
  /** How far the rows' tints stay inside the card's sides (see `emphasisInset`). */
  tintInset: number
  selectedId: string | null
  onSelect: (id: string) => void
}) {
  const labels = useRef<SVGGElement>(null)
  const drawn = rows.flatMap(row => [labelText(row.lifetime), ...(row.crossfade ? [row.crossfade.before, row.crossfade.after] : [])])
  const advanceOf = useTextAdvances(labels, '.di-lifetime-label', drawn.join('\n'), text =>
    estimate(text, rows.find(row => labelText(row.lifetime) === text)?.lifetime ?? []),
  )
  return (
    <g className="di-rows" ref={labels}>
      {rows.map(row => (
        <Row
          key={row.text.key}
          row={row}
          service={service}
          top={top}
          clipId={clipId}
          tintInset={tintInset}
          advanceOf={advanceOf}
          selectedId={selectedId}
          onSelect={onSelect}
        />
      ))}
    </g>
  )
}

/** The pill's width while a transition crossfades two labels: between their advances. */
function pillAdvance(row: DrawnRow, advanceOf: (text: string) => number): number {
  if (!row.crossfade) return advanceOf(labelText(row.lifetime))
  const {before, after, local} = row.crossfade
  return advanceOf(before) + (advanceOf(after) - advanceOf(before)) * local
}

function Row({
  row,
  service,
  top,
  clipId,
  tintInset,
  advanceOf,
  selectedId,
  onSelect,
}: {
  row: DrawnRow
  service: string
  top: number
  clipId: string
  tintInset: number
  advanceOf: (text: string) => number
  selectedId: string | null
  onSelect: (id: string) => void
}) {
  const selectControl = useSelectControl()
  const {text, entry} = row
  const {noteGap} = registrationRowMetrics
  const band = {x: -halfWidth + tintInset, y: top + text.top, width: 2 * (halfWidth - tintInset), height: text.bottom - text.top}
  // The pill under the name starts where the name does; on the name's line it ends at the line's right.
  const pill = textPill(text.inline ? rightX : textX, top + text.pill, pillAdvance(row, advanceOf), text.inline ? 'end' : 'start')
  const implementationId = entry.implementationId ?? entry.id
  // Its place in its own revision (After's, or Before's for a removed row), not among the rows either revision has.
  const position = `registration ${entry.position + 1} of ${entry.count} of ${service}`
  const resolved = entry.resolved ? ', the one a single injection gets: the last registration' : ''
  const change = row.statusParts.length ? `, ${describeChange(row.statusChange)}` : ''
  const lifetime = labelText(row.lifetime)
  const select = (id: string, selected: boolean, label: string) => ({
    role: 'button',
    tabIndex: 0,
    'aria-label': label,
    ...selectControl(selected),
    onClick: (event: {stopPropagation: () => void}) => {
      event.stopPropagation()
      onSelect(id)
    },
    onKeyDown: (event: Parameters<typeof activate>[0]) => activate(event, () => onSelect(id)),
  })
  const label = (pieces: readonly DiSpan[], key: string, opacity?: number) => (
    <text
      key={key}
      className={`node-detail di-lifetime-label pk-diff-text ${row.lifetimeKind}`}
      data-label={labelText(pieces)}
      x={text.inline ? rightX : textX}
      y={top + text.pill}
      {...(text.inline ? {textAnchor: 'end'} : {})}
      opacity={opacity}
      {...(pieces.every(span => span.code) ? identifier : {})}
    >
      {pieces.map(span =>
        span.tone ? (
          <tspan
            key={`${span.tone}:${span.text}`}
            className={toneClass[span.tone]}
            {...(span.tone === 'arrow' ? {} : {'data-change-hue': toneHue[span.tone], ...changedValueOf([entry.id])})}
          >
            {span.text}
          </tspan>
        ) : (
          span.text
        ),
      )}
    </text>
  )
  // Two entities, each its own element with its own change: the implementation (the mark, the name and the row's
  // status line) and the registration (its pill, filled with its change when it was added or removed, or showing its
  // lifetime old → new). The row is never filled: change colors never nest.
  const filled = row.status === 'added' || row.status === 'removed'
  return (
    <g
      className="di-row"
      opacity={row.opacity}
      {...(row.dy ? {transform: `translate(0 ${row.dy})`} : {})}
      data-row-change={row.status}
      {...(row.struck ? {'data-struck': ''} : {})}
      // A row not yet arrived, or already gone, keeps its room but is no part of the card: not drawn, focused or hit.
      {...(row.opacity > 0 ? {} : {visibility: 'hidden', 'aria-hidden': true})}
    >
      {text.rule !== undefined && (
        <line
          className="di-row-rule"
          x1={textX}
          x2={rightX}
          y1={top + text.rule}
          y2={top + text.rule}
          {...(row.rule === undefined || row.rule >= 1 ? {} : {opacity: row.rule})}
          clipPath={`url(#${clipId})`}
        />
      )}
      <g
        className="di-row-implementation"
        data-entity-id={implementationId}
        style={emphasisStyle(row.emphasis.implementation)}
        {...select(
          implementationId,
          selectedId === implementationId,
          `Inspect implementation ${entry.implementation}, ${position}, ${lifetime}${resolved}${change}`,
        )}
      >
        <title>{`${entry.implementation}, ${lifetime}${resolved}${change}`}</title>
        <rect className="di-row-tint" clipPath={`url(#${clipId})`} {...band} />
        {selectedId === implementationId && <rect className="di-zone-highlight" clipPath={`url(#${clipId})`} {...band} />}
        <LifetimeMark lifetime={row.lifetimeKind} top={top + text.mark.top} bottom={top + text.mark.bottom} pattern={row.pattern} />
        <g className="di-card-text" aria-hidden="true">
          {row.names.flatMap(({lines, tone}) =>
            lines.map(line => (
              <text
                key={`${tone ?? ''}:${line.y}`}
                className="node-label di-implementation"
                x={textX}
                y={top + line.y}
                {...identifier}
                {...(text.wrap ? {[wrapAttribute]: `name-${tone ?? ''}-${text.key}`} : {})}
              >
                <tspan {...toneAttributes(tone, [implementationId])}>{line.text}</tspan>
              </text>
            )),
          )}
        </g>
        {/* Only while emphasized, as its status line is: an endpoint draws no empty status cell. */}
        {row.statusParts.length > 0 && row.emphasis.implementation > markVisible && (
          <g className="di-row-status" {...surfaceMark('status')}>
            <SvgChangeStatus
              change={row.statusChange}
              parts={row.statusParts}
              emphasis={row.emphasis.implementation}
              x={rightX}
              y={top + text.status.y}
              anchor="end"
            />
          </g>
        )}
        <rect className="di-row-hit" {...band} />
      </g>
      <g
        className="di-row-registration"
        data-entity-id={entry.id}
        {...(filled ? {'data-change': row.status} : {})}
        style={emphasisStyle(row.emphasis.registration)}
        {...select(
          entry.id,
          selectedId === entry.id,
          `Inspect ${position}, ${lifetime}${resolved}, ${describeChange({status: row.status})}`,
        )}
      >
        <title>{`${lifetime}: the registration's lifetime`}</title>
        <LifetimePill box={pill} tint="di-tint-registration" selected={selectedId === entry.id} />
        <g className="di-card-text" aria-hidden="true">
          {row.crossfade
            ? [
                label([{text: row.crossfade.before, code: !!entry.scope}], 'before', 1 - row.crossfade.local),
                label([{text: row.crossfade.after, code: !!entry.scope}], 'after', row.crossfade.local),
              ]
            : label(row.lifetime, 'label')}
          {row.resolved > 0 && (
            <text
              className="node-detail di-resolved"
              x={text.note.beside ? pill.x + pill.width + noteGap : textX}
              y={top + text.note.y}
              opacity={row.resolved}
            >
              {resolvedNote}
            </text>
          )}
        </g>
        <rect className="di-row-hit" {...pill} />
      </g>
    </g>
  )
}
