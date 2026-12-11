import {memo, useEffect, type CSSProperties, type KeyboardEvent} from 'react'
import {classifyChange, isDrawn, otherToken, statusParts} from '@githubnext/projections-renderer-kit'
import {categoryOf, changedValueOf, identifier, statusOf} from '@githubnext/projections-renderer-sdk/presentation'
import type {Circle} from './transition.js'
import {useHeldPane, useSelectControl} from '@githubnext/projections-renderer-kit/react'
import {flagLimit, offsetRing, offsetRingShare, ringClearance, statusPartGap} from './constants.js'
import {changeText, type ChangePart, type ValueChangePart} from './changes.js'
import type {Ink} from './ink.js'
import type {MutedPaint} from './accent.js'

/**
 * One change a modified item's status line names (`circleChanges`): an old value struck through and its new one; a
 * value's difference alone (`+340 B`); or a flag gained or lost, its sign before it. All unpainted, as the kit's
 * `ValueText paint={false}` is: the circle's change ring is drawn around them, and change colors never nest. A held
 * pane shows its own side's value alone, and the flags its side has.
 */
function ChangeSpans({part, pane}: {part: ChangePart; pane: 'before' | 'after' | undefined}) {
  if (part.type === 'flag') {
    // A held pane shows the flags its side has: a gained flag in After, a lost one in Before.
    if (!pane) {
      return (
        <>
          <tspan className="fp-change-sign">{part.gained ? '+ ' : '− '}</tspan>
          <tspan className={part.gained ? 'fp-change-now' : 'fp-change-was'}>{part.flag}</tspan>
        </>
      )
    }
    if (pane !== (part.gained ? 'after' : 'before')) {
      return null
    }
    return <tspan className="fp-change-now">{part.flag}</tspan>
  }
  if (part.type === 'delta' && !pane) {
    return <tspan className="fp-change-now">{changeText(part)}</tspan>
  }
  return <ValueSpans part={part.type === 'delta' ? part.values : part} pane={pane} />
}

/** A changed value as `ChangeSpans` draws it: what it is (`weight`), the old value struck through, the new, its unit. */
function ValueSpans({part, pane}: {part: ValueChangePart; pane: 'before' | 'after' | undefined}) {
  const key = part.key ? <tspan className="fp-change-key">{`${part.key} `}</tspan> : null
  const unit = part.unit ? <tspan className="fp-change-key">{` ${part.unit}`}</tspan> : null
  if (pane) {
    return (
      <>
        {key}
        <tspan className="fp-change-now">{pane === 'before' ? part.before : part.after}</tspan>
        {unit}
      </>
    )
  }
  return (
    <>
      {key}
      <tspan className="fp-change-was">{part.before}</tspan>
      <tspan className="fp-change-sign"> → </tspan>
      <tspan className="fp-change-now">{part.after}</tspan>
      {unit}
    </>
  )
}

/**
 * A change's status as one centred line (`+ Added`), for a circle's reserved status band. A modified item's line names
 * what changed in it (`~ 61 → 70 lines`) in place of `Modified`, marked as that item's change (the SDK's
 * `changedValueOf`); the line names the item whose status it is (`statusOf`), as it is drawn apart from its circle.
 */
function StatusLine({
  id,
  row,
  changes,
  emphasis,
  y,
  marks,
}: {
  id: string
  row: Circle['row']
  changes: readonly ChangePart[]
  emphasis: number
  y: number
  marks: Readonly<Record<string, string>>
}) {
  const pane = useHeldPane()
  const parts = isDrawn(emphasis) ? statusParts(row) : []
  if (!parts.length) return null
  return (
    <text
      y={y}
      textAnchor="middle"
      dominantBaseline="central"
      className="pk-svg-status fp-status"
      opacity={Math.min(1, emphasis)}
      aria-hidden="true"
      {...statusOf([id])}
      {...marks}
    >
      {parts.map((part, index) =>
        part.status === 'modified' && changes.length ? (
          <tspan key={part.status} dx={index ? statusPartGap : 0}>
            <tspan className={`pk-status-part ${part.status}`} data-change-status={part.status}>{`${part.glyph} `}</tspan>
            <tspan {...(pane ? {} : changedValueOf([id]))}>
              {changes.map((change, at) => (
                <tspan key={changeText(change)} dx={at ? statusPartGap : 0}>
                  <ChangeSpans part={change} pane={pane} />
                </tspan>
              ))}
            </tspan>
          </tspan>
        ) : (
          <tspan
            key={part.status}
            className={`pk-status-part ${part.status}`}
            data-change-status={part.status}
            dx={index ? statusPartGap : 0}
          >
            {`${part.glyph} ${part.label}`}
          </tspan>
        ),
      )}
    </text>
  )
}

/** A change's glyph alone (`+`, `−`, `~`, `→`), for a circle too small for its status line. */
function StatusGlyph({
  row,
  emphasis,
  y,
  marks,
}: {
  row: Circle['row']
  emphasis: number
  y: number
  marks: Readonly<Record<string, string>>
}) {
  const parts = isDrawn(emphasis) ? statusParts(row) : []
  if (!parts.length) return null
  return (
    <text
      y={y}
      textAnchor="middle"
      dominantBaseline="central"
      className="pk-svg-status fp-glyph"
      opacity={Math.min(1, emphasis)}
      aria-hidden="true"
      {...marks}
    >
      {parts.map(part => (
        <tspan key={part.status} className={`pk-status-part ${part.status}`} data-change-status={part.status}>
          {part.glyph}
        </tspan>
      ))}
    </text>
  )
}

/** A flag a leaf carries (`data.flags`) as drawn: its key and its palette paint. */
export interface DrawnFlag {
  key: string
  label: string
  paint: string
}

/**
 * Where a circle's flag dots go: a centred row near the bottom, inside the change ring, as many as fit (the
 * accessible name lists every flag); none on tiny circles. They keep `inset` in from its edge, clear of where a change
 * ring and its gap go (`ringRoom`), but whether it carries any is the whole circle's size.
 */
export function flagDots(r: number, count: number, inset = 0): {x: number; y: number; r: number}[] {
  if (!count || r < 6) return []
  const inner = r - inset
  const dot = Math.max(1.5, Math.min(5, inner * 0.16))
  const step = dot * 2.5
  const reach = inner - ringClearance - dot
  let shown = Math.min(count, flagLimit)
  while (shown > 1 && ((shown - 1) / 2) * step > reach * 0.85) shown--
  const half = ((shown - 1) / 2) * step
  const y = Math.min(inner - dot * 1.9, Math.sqrt(reach * reach - half * half))
  return Array.from({length: shown}, (_, index) => ({x: (index - (shown - 1) / 2) * step, y, r: dot}))
}

/**
 * A leaf's flags as dots in their palette colors, each outlined in the canvas color so it reads on any fill. The
 * same colors as the kinds of those names, so the legend names both; marked as a category of their own (`flag:<kind>`),
 * as a dot is the kind's full color while a circle of that kind is filled with it muted (`mutedPaint`).
 */
function FlagDots({flags, r, inset}: {flags: readonly DrawnFlag[]; r: number; inset: number}) {
  const dots = flagDots(r, flags.length, inset)
  if (!dots.length) return null
  return (
    <g className="fp-flags" aria-hidden="true">
      {dots.map((dot, index) => (
        <circle
          key={flags[index]!.key}
          className="fp-flag"
          data-flag={flags[index]!.key}
          data-projections-category={`flag:${flags[index]!.key}`}
          cx={dot.x}
          cy={dot.y}
          r={dot.r}
          style={{fill: flags[index]!.paint}}
        />
      ))}
    </g>
  )
}

export interface Drawn {
  circle: Circle
  id: string
  row: Circle['row']
  r: number
  emphasis: number
  changed: boolean
  paint: string | undefined
  folder: boolean
  select: () => void
  label: string
  text: string | undefined
  status: 'line' | 'glyph' | undefined
  labelY: number
  statusY: number
  arc: 'top' | 'bottom' | 'inside'
  flags: readonly DrawnFlag[]
  removedGhost: boolean
  /** What the circle stands on: the stage at the top level, else its folder's fill (see `.fp-packing` in styles.css). */
  ground: 'stage' | 'folder'
  /** A folder with emphasized changes inside it: its change ring is neutral, so change colors never nest (`withHolders`). */
  holdsChanges: boolean
  /** What changed in a modified item, as its status line names it (`circleChanges`). */
  changes: readonly ChangePart[]
  /** The ink of its name and status, contrasting with what they are drawn on (`labelInk`). */
  ink: Ink
  /** A file's muted fill and the accent ink of its name and status (`mutedPaint`), when its colors resolve. */
  muted: MutedPaint | undefined
  /** Whether its status lies on its fill (`liesWithin`), where it takes its label's accent rather than its change's hue. */
  statusOnFill: boolean
}

/**
 * The room a change ring and its gap take inside a circle's edge (less on a small circle). Every file's flag dots keep
 * clear of it, changed or not, so they sit in the same place at every step and in every comparison.
 */
export const ringRoom = (r: number) => Math.min(offsetRing.width + offsetRing.gap, r * offsetRingShare)

/**
 * How far in from a changed file's edge its fill shows: past the change ring and the gap of ground color drawn over the
 * fill inside it (`gapRing`), so the ring stands apart from the fill (less on a small circle); none for anything else.
 * The fill itself is always the whole circle, so nothing moves or resizes when status appears.
 */
export function fillInset(r: number, {folder, changed}: {folder: boolean; changed: boolean}): number {
  return folder || !changed ? 0 : ringRoom(r)
}

/** The gap of ground color between a changed file's ring and its fill, as a stroke: its radius and width; none when no room. */
export function gapRing(r: number, inset: number): {r: number; width: number} | undefined {
  const width = inset - offsetRing.width
  return width > 0 ? {r: r - offsetRing.width - width / 2, width} : undefined
}

/**
 * The accent a file's name and status are drawn in (`mutedPaint`), and how they are marked as its category's: a removed
 * file's ghost fades, so its words take the text ink instead.
 */
function accentOf({muted, removedGhost}: Pick<Drawn, 'muted' | 'removedGhost'>): MutedPaint | undefined {
  return removedGhost ? undefined : muted
}

/** A label's accent ink as the custom property its styles read. */
function inkStyle(muted: MutedPaint): CSSProperties & Record<'--fp-ink', string> {
  return {'--fp-ink': muted.ink.color}
}

/** Performance marks for each layout and label placement, so tests and profiles can see when they run. */
export const layoutMark = 'file-packing:layout'
export const labelsMark = 'file-packing:labels'
export const drawMark = 'file-packing:draw'

/**
 * Every circle, then their names and status in one layer above them, so a child never covers its folder's name;
 * each circle's accessible name carries both. Memoized: hover and tooltips never redraw the circles.
 */
export const Circles = memo(
  ({drawn, selectedId, arcIds}: {drawn: readonly Drawn[]; selectedId: string | null; arcIds: ReadonlyMap<string, string>}) => {
    const selectControl = useSelectControl()
    useEffect(() => {
      performance.mark(drawMark)
    })
    return (
      <>
        {drawn.map(
          ({circle, id, row, r, emphasis, changed, paint, folder, select, label, removedGhost, flags, ground, holdsChanges, muted}) => {
            const inset = fillInset(r, {folder, changed})
            const gap = isDrawn(emphasis) ? gapRing(r, inset) : undefined
            return (
              <g
                key={id}
                data-entity-id={id}
                data-projections-unit=""
                data-ground={ground}
                className={`fp-node ${folder ? 'fp-folder' : 'fp-file'}${selectedId === id ? ' selected' : ''}`}
                transform={`translate(${circle.x},${circle.y})`}
                opacity={circle.opacity}
                role="button"
                tabIndex={0}
                aria-label={label}
                {...selectControl(selectedId === id)}
                onClick={select}
                onKeyDown={(event: KeyboardEvent) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    select()
                  }
                }}
              >
                <circle
                  className="fp-surface"
                  data-projections-edge=""
                  r={r}
                  {...(folder ? {} : {'data-projections-category': circle.category ?? ''})}
                  style={
                    folder
                      ? undefined
                      : {
                          fill: muted?.fill ?? paint ?? `var(--projections-${otherToken})`,
                          fillOpacity: removedGhost ? 1 - 0.6 * Math.min(1, emphasis) : undefined,
                        }
                  }
                />
                {gap && <circle className="fp-gap" r={gap.r} strokeWidth={gap.width} opacity={Math.min(1, emphasis)} />}
                {!folder && flags.length > 0 && <FlagDots flags={flags} r={r} inset={ringRoom(r)} />}
                {isDrawn(emphasis) && changed && (
                  <circle
                    className={`fp-emphasis ${classifyChange(row)}${holdsChanges ? ' pk-holds-changes' : ''}`}
                    data-change-hue={classifyChange(row)}
                    data-projections-edge=""
                    r={Math.max(0, folder ? r - 1 : r - offsetRing.width / 2)}
                    opacity={Math.min(1, emphasis)}
                  />
                )}
              </g>
            )
          },
        )}
        <g className="fp-labels" aria-hidden="true">
          {drawn
            .filter(({text, status}) => text !== undefined || status !== undefined)
            .map(
              ({
                circle,
                id,
                row,
                r,
                emphasis,
                folder,
                text,
                status,
                labelY,
                statusY,
                arc,
                ground,
                holdsChanges,
                changes,
                ink,
                muted,
                removedGhost,
                statusOnFill,
              }) => {
                const accent = accentOf({muted, removedGhost})
                // Words in the language's accent are its category's, drawn apart from its circle (`categoryOf`).
                const marks = accent && circle.category !== undefined ? categoryOf(id, circle.category) : {}
                // Status words are the category's only where they lie on its fill: elsewhere they keep their change's hue.
                const statusMarks = statusOnFill ? marks : {}
                return (
                  <g
                    key={id}
                    data-label-for={id}
                    {...(holdsChanges ? {className: 'pk-holds-changes'} : {})}
                    data-ground={ground}
                    data-ink={accent ? 'accent' : ink}
                    style={accent ? inkStyle(accent) : undefined}
                    {...(folder ? {'data-folder': ''} : {})}
                    transform={`translate(${circle.x},${circle.y})`}
                    opacity={circle.opacity}
                  >
                    {text !== undefined &&
                      (folder && arc !== 'inside' ? (
                        <>
                          <defs>
                            {/* Left to right over the top, or under the bottom, so the name reads upright either way. */}
                            <path id={arcIds.get(id)} d={`M ${-r} 0 A ${r} ${r} 0 0 ${arc === 'bottom' ? 0 : 1} ${r} 0`} />
                          </defs>
                          <text className="fp-label fp-folder-label" data-arc={arc} dominantBaseline="central" {...identifier}>
                            {/* WebKit doesn't inherit dominant-baseline into a textPath: without its own, the name sits above the outline. */}
                            <textPath href={`#${arcIds.get(id)}`} startOffset="50%" textAnchor="middle" dominantBaseline="central">
                              {text}
                            </textPath>
                          </text>
                        </>
                      ) : (
                        <text
                          className={folder ? 'fp-label fp-folder-label' : 'fp-label'}
                          y={labelY}
                          textAnchor="middle"
                          dominantBaseline="central"
                          {...(folder ? {'data-arc': arc} : {})}
                          {...identifier}
                          {...marks}
                        >
                          {text}
                        </text>
                      ))}
                    {status === 'line' && (
                      <StatusLine id={id} row={row} changes={changes} emphasis={emphasis} y={statusY} marks={statusMarks} />
                    )}
                    {status === 'glyph' && <StatusGlyph row={row} emphasis={emphasis} y={statusY} marks={statusMarks} />}
                  </g>
                )
              },
            )}
        </g>
      </>
    )
  },
)
