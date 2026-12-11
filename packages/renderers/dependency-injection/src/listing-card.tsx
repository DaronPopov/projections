import {useMemo} from 'react'
import {identifier} from '@githubnext/projections-renderer-sdk/presentation'
import {changeMark, classifyChange, describeChange, unionFormMark, type StatusPart} from '@githubnext/projections-renderer-kit'
import {CardChangeMarks, cardCornerRadius, useSelectControl} from '@githubnext/projections-renderer-kit/react'
import type {ChangeStatus} from '@githubnext/projections-schemas'
import {activate} from './card.js'
import {listingUnionForm, markVisible} from './constants.js'
import {DependencyLine} from './diff-lines.js'
import type {DiDiff, DiDiffUnit, DiListing} from './diff-model.js'
import {diMetrics, halfWidth, rightX, textX} from './geometry.js'
import {lifetimePattern} from './lifetime-mark.js'
import type {DiUnit} from './model.js'
import {collectors} from './collection.js'
import type {RegistrationsText} from './registration-text.js'
import {entryLifetime} from './facets.js'
import type {DiRowFrame} from './listing-transition.js'
import type {DiUnitFrame} from './transition.js'
import {emphasisStyle, RegistrationRows, shownRevisions, toneAttributes, type DrawnRow} from './registrations-card.js'
import {rowChangeParts, type RowChange} from './registrations.js'

/*
 * A card that lists its registrations (`listsRegistrations`): the kit graph card's look, its service's type on the
 * kind line (with its key or note at the right), then a row per registration (`RegistrationRows`), and in diff mode the
 * links it gained and lost. Its changes are its rows', so it is drawn neutral when any row changed; a card added or
 * removed whole takes its change's fill, and its rows none of their own.
 */

/**
 * A row's emphasis, for each of its entities (see `DrawnRow.emphasis`): the host's emphasis of its change, scoped to the
 * step of its registration (`id`) and of its implementation; none for an unchanged row.
 */
function rowEmphasis(
  status: ChangeStatus,
  rows: {id: string; implementationId?: string | undefined},
  emphasis: (change: RowChange, id?: string) => number,
  /** The implementation's own change on a row whose registration is unchanged (see `implementationChange`). */
  implementation?: RowChange,
): DrawnRow['emphasis'] {
  const implementationId = rows.implementationId ?? rows.id
  if (status === 'unchanged') return {implementation: implementation ? emphasis(implementation, implementationId) : 0, registration: 0}
  return {implementation: emphasis({status}, implementationId), registration: emphasis({status}, rows.id)}
}

/** Which revision a transition card shows now: Before's until its unit's step is half done (`DiUnitFrame.unit`). */
const shownSide = (frame: Pick<DiUnitFrame, 'unit' | 'before'>): 'before' | 'after' => (frame.unit === frame.before ? 'before' : 'after')

/** Whether a listing's rows draw a change of their own: only when the card is in both revisions. */
const rowsMarked = (card: {before?: DiUnit | undefined; after?: DiUnit | undefined}) => !!card.before && !!card.after

/**
 * The service's part's accessible name: its type, its key or container name (which tell listings of one type apart),
 * how many registrations its revision has, and its change.
 */
export function serviceLabel(unit: DiUnit, speech: string): string {
  const key = unit.key ? `, keyed ${unit.key}` : ''
  const note = !unit.key && unit.note ? `, ${unit.note}` : ''
  const who = collectors(unit)
  const collection = who === undefined ? '' : `, every registration injected as a collection by ${who}`
  return `Inspect service ${unit.service ?? unit.implementation}${key}${note}, ${unit.entries.length} registrations${collection}, ${speech}`
}

/**
 * The service's part: its type on the kind lines, its key or note, and its hit area from the card's top to the rows,
 * in the revision `show` names, or both (see `shownRevisions`).
 */
function ServicePart({
  unit,
  layout,
  show,
  top,
  clipId,
  tintInset,
  label,
  change,
  selected,
  onSelect,
}: {
  unit: DiUnit
  layout: RegistrationsText
  show: 'both' | 'before' | 'after'
  top: number
  clipId: string
  tintInset: number
  label: string
  change: ReturnType<typeof changeMark> | Record<string, never>
  selected: boolean
  onSelect: (id: string) => void
}) {
  const selectControl = useSelectControl()
  const id = unit.serviceId ?? unit.id
  const note = layout.note
  const box = {x: -halfWidth + tintInset, y: top + tintInset, width: 2 * (halfWidth - tintInset), height: layout.split - tintInset}
  return (
    <g className="di-service">
      <rect className="di-tint di-tint-contract" clipPath={`url(#${clipId})`} {...box} />
      {selected && <rect className="di-zone-highlight" clipPath={`url(#${clipId})`} {...box} />}
      <g className="di-card-text" aria-hidden="true">
        {shownRevisions(layout.kind, show).flatMap(({lines, tone}) =>
          lines.map(line => (
            <text key={`${tone ?? ''}:${line.y}`} className="node-kind di-contract" x={textX} y={top + line.y} {...identifier}>
              <tspan {...toneAttributes(tone, [id])}>{line.text}</tspan>
            </text>
          )),
        )}
        {note &&
          shownRevisions(note.lines, show).flatMap(({lines, tone}) =>
            lines.map(line => (
              <text
                key={`${tone ?? ''}:${line.y}`}
                className="node-detail di-key"
                x={note.beside ? rightX : textX}
                y={top + line.y}
                {...(note.beside ? {textAnchor: 'end'} : {})}
              >
                {line.spans.map(span => (
                  <tspan key={`${span.code}:${span.text}`} {...(span.code ? identifier : {})} {...toneAttributes(tone, [id])}>
                    {span.text}
                  </tspan>
                ))}
              </text>
            )),
          )}
        {layout.collection &&
          shownRevisions(layout.collection, show).flatMap(({lines, tone}) =>
            lines.map(line => (
              <text key={`${tone ?? ''}:${line.y}`} className="node-detail di-collection" x={textX} y={top + line.y}>
                <tspan {...toneAttributes(tone, [id])}>{line.text}</tspan>
              </text>
            )),
          )}
      </g>
      <rect
        className="di-zone di-zone-contract"
        data-entity-id={id}
        {...box}
        role="button"
        tabIndex={0}
        aria-label={label}
        {...selectControl(selected)}
        {...change}
        onClick={event => {
          event.stopPropagation()
          onSelect(id)
        }}
        onKeyDown={event => activate(event, () => onSelect(id))}
      >
        <title>{label}</title>
      </rect>
    </g>
  )
}

/** The card's surface, and its whole fill when it was added or removed whole (its rows then mark nothing). */
function Surface({top, height, clipId, tone}: {top: number; height: number; clipId: string; tone?: string | undefined}) {
  return (
    <>
      <defs>
        <clipPath id={clipId}>
          <rect className="di-card-clip" x={-halfWidth} y={top} width={diMetrics.width} height={height} rx={cardCornerRadius} />
        </clipPath>
      </defs>
      <rect
        className="di-card-surface"
        data-projections-edge=""
        x={-halfWidth}
        y={top}
        width={diMetrics.width}
        height={height}
        rx={cardCornerRadius}
      />
      {tone && (
        <g className="di-card-fill" data-change={tone}>
          <rect className="di-slice" clipPath={`url(#${clipId})`} x={-halfWidth} y={top} width={diMetrics.width} height={height} />
        </g>
      )}
    </>
  )
}

/** Diff mode's listing card: both revisions' registrations matched into rows (`diListing`), each with its change. */
export function ListingDiffCard({
  card,
  listing,
  diff,
  emphasis,
  selectedId,
  onSelect,
  clipId,
  inset,
  fillInset,
  status,
  speech,
}: {
  card: DiDiffUnit
  listing: DiListing
  diff: DiDiff
  emphasis: (change: {status: ChangeStatus}, id?: string) => number
  selectedId: string | null
  onSelect: (id: string) => void
  clipId: string
  inset: number
  fillInset: number
  /** The footer's status words (`unitStatusParts`). */
  status: readonly StatusPart[]
  /** The card's change in words, for the service's accessible name. */
  speech: string
}) {
  const unit = card.unit
  const top = -diMetrics.height / 2
  const marked = rowsMarked(card)
  const classification = classifyChange(card)
  const linkEmphasis = (id: string) => emphasis({status: card.dependencies.find(item => item.id === id)?.change ?? 'unchanged'}, id)
  const strength =
    classification !== 'unchanged' ? emphasis(card, card.id) : Math.max(0, ...card.dependencies.map(item => linkEmphasis(item.id)))
  const holdsChanges =
    (marked && listing.rows.some(({row, implementation}) => rowChangeParts(row, implementation).length > 0)) ||
    card.dependencies.length > 0 ||
    serviceTextChanged(listing.layout)
  const tone = classification === 'unchanged' && card.dependencies.length ? 'modified' : classification
  const rows = useMemo(
    () =>
      listing.rows.map(({row, implementation, lifetime, text}): DrawnRow => {
        const {entry} = row
        const rowStatus = marked ? row.status : 'unchanged'
        const named = marked ? implementation : undefined
        return {
          text,
          dy: 0,
          names: shownRevisions(text.names, 'both'),
          struck: rowStatus === 'removed',
          entry,
          status: rowStatus,
          statusParts: marked ? rowChangeParts(row, implementation) : [],
          statusChange: named ?? {status: rowStatus},
          emphasis: rowEmphasis(rowStatus, entry, emphasis, named),
          opacity: 1,
          lifetime,
          resolved: (card.after ? row.after : row.before)?.resolved ? 1 : 0,
          lifetimeKind: entry.lifetime,
          pattern: lifetimePattern(entry.lifetime, text.mark.bottom - text.mark.top),
        }
      }),
    [listing, card, marked, emphasis],
  )
  const serviceRow = unit.serviceId ? diff.row(unit.serviceId) : undefined
  return (
    <g
      transform={`translate(${card.x} ${card.y})`}
      data-unit-id={card.id}
      data-entity-id={card.id}
      data-projections-unit=""
      className={`di-card di-diff-card di-listing${holdsChanges ? ' pk-holds-changes' : ''}`}
      {...changeMark(card)}
      style={emphasisStyle(strength)}
    >
      <Surface top={top} height={card.height} clipId={clipId} tone={!holdsChanges && tone !== 'unchanged' ? tone : undefined} />
      <ServicePart
        unit={unit}
        layout={listing.layout}
        show="both"
        top={top}
        clipId={clipId}
        tintInset={fillInset}
        label={serviceLabel(unit, speech)}
        change={serviceRow ? changeMark(serviceRow) : {}}
        selected={selectedId === unit.serviceId}
        onSelect={onSelect}
      />
      {tone !== 'unchanged' && strength > markVisible && (
        <CardChangeMarks
          change={classification === 'unchanged' ? {status: 'modified'} : card}
          classification={tone}
          parts={status}
          emphasis={strength}
          x={-halfWidth}
          y={top}
          width={diMetrics.width}
          height={card.height}
          inset={inset}
          fill={false}
        />
      )}
      <RegistrationRows
        rows={rows}
        service={unit.service ?? unit.implementation}
        top={top}
        clipId={clipId}
        tintInset={fillInset}
        selectedId={selectedId}
        onSelect={onSelect}
      />
      <g className="di-card-text" aria-hidden="true">
        {listing.layout.dependencies.map(line => (
          <DependencyLine
            key={line.y}
            dependencies={card.dependencies}
            pieces={line.pieces}
            y={top + line.y}
            emphasis={linkEmphasis}
            wrap={listing.layout.dependencies.length > 1}
            owners={unit.implementationId ? [unit.implementationId] : []}
          />
        ))}
      </g>
    </g>
  )
}

/** A transition row as drawn (`DrawnRow`): its frame (`DiRowFrame`), its pill crossfading a changed lifetime. */
function drawnRow(row: DiRowFrame, emphasize: (change: {status: ChangeStatus}, id?: string) => number): DrawnRow {
  const before = row.row.before ? entryLifetime(row.row.before) : undefined
  const after = row.row.after ? entryLifetime(row.row.after) : undefined
  const crossfading = before !== undefined && after !== undefined && before !== after && row.local > 0 && row.local < 1
  const implementation = row.status === 'unchanged' ? row.implementation : undefined
  const emphasis = rowEmphasis(row.status, {id: row.stepRow, implementationId: row.implementationStepRow}, emphasize, implementation)
  return {
    text: row.text,
    dy: row.dy,
    rule: row.rule,
    names: shownRevisions(row.text.names, row.revision),
    struck: row.status === 'removed' && emphasis.implementation > markVisible,
    statusParts: rowChangeParts(row.row, implementation),
    statusChange: implementation ?? {status: row.status},
    entry: row.entry,
    status: row.status,
    emphasis,
    opacity: row.opacity,
    lifetime: [{text: entryLifetime(row.entry), code: !!row.entry.scope}],
    crossfade: crossfading ? {before, after, local: row.local} : undefined,
    resolved: row.resolved,
    lifetimeKind: row.entry.lifetime,
    pattern: row.pattern,
  }
}

/**
 * Whether a diff card's service part shows a value changed between the revisions in its hue (its type, its key or
 * note, or who injects its registrations as a collection): the card holds that change, so it stays neutral.
 */
function serviceTextChanged(layout: RegistrationsText): boolean {
  return layout.kind.before !== undefined || layout.note?.lines.before !== undefined || layout.collection?.before !== undefined
}

/** A transition card that lists its registrations, at one moment: each row as it is now (`DiRowFrame`). */
export function ListingCard({
  frame,
  listing,
  height,
  emphasis,
  emphasize,
  status,
  selectedId,
  onSelect,
  clipId,
  inset,
  tintInset,
}: {
  frame: DiUnitFrame
  listing: NonNullable<DiUnitFrame['listing']>
  /** A one-registration card's height, whose centre `frame.y` is; this card is `frame.height` tall from the same top. */
  height: number
  emphasis: number
  /** The host's emphasis for a change, for the rows (each follows its registration's step). */
  emphasize: (change: {status: ChangeStatus}, id?: string) => number
  /** The footer's status words (`unitStatusParts`). */
  status?: readonly StatusPart[] | undefined
  selectedId: string | null
  onSelect: (id: string) => void
  clipId: string
  inset: number
  tintInset: number
}) {
  const top = -height / 2
  const rows = listing.rows.map(row => drawnRow(row, emphasize))
  // A row holds a change when it says one (its status line: its registration's, or its implementation's own) while
  // that change is emphasized, whichever entity's step that follows.
  const holdsChanges = rows.some(
    row => row.statusParts.length > 0 && Math.max(row.emphasis.implementation, row.emphasis.registration) > markVisible,
  )
  const unit = frame.unit
  return (
    <g
      transform={`translate(${frame.x} ${frame.y})`}
      opacity={frame.opacity}
      data-unit-id={frame.id}
      data-entity-id={frame.id}
      data-projections-unit=""
      className={`di-card di-listing${holdsChanges ? ' pk-holds-changes' : ''}`}
      {...unionFormMark(listingUnionForm)}
    >
      <Surface top={top} height={frame.height} clipId={clipId} />
      <CardChangeMarks
        change={frame}
        classification={classifyChange(frame)}
        parts={status}
        emphasis={emphasis}
        x={-halfWidth}
        y={top}
        width={diMetrics.width}
        height={frame.height}
        inset={inset}
      />
      <ServicePart
        unit={unit}
        layout={listing.layout}
        show={shownSide(frame)}
        top={top}
        clipId={clipId}
        tintInset={tintInset}
        label={serviceLabel(unit, describeChange(frame))}
        change={{}}
        selected={selectedId === unit.serviceId}
        onSelect={onSelect}
      />
      <RegistrationRows
        rows={rows}
        service={unit.service ?? unit.implementation}
        top={top}
        clipId={clipId}
        tintInset={tintInset}
        selectedId={selectedId}
        onSelect={onSelect}
      />
    </g>
  )
}
