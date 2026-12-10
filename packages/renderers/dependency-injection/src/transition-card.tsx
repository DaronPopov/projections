import {useRef, type ReactNode} from 'react'
import {identifier} from '@githubnext/projections-renderer-sdk/presentation'
import {classifyChange, describeChange, textPill} from '@githubnext/projections-renderer-kit'
import {CardChangeMarks, cardCornerRadius, useSelectControl} from '@githubnext/projections-renderer-kit/react'
import {unitParts, type DiUnit} from './model.js'
import type {DiUnitFrame} from './transition.js'
import {diMetrics, selfRegistered} from './geometry.js'
import {markSpan} from './lifetime-mark.js'
import {
  LifetimeMark,
  activate,
  advance,
  halfWidth,
  headerHeight,
  kindBaseline,
  labelBaseline,
  lifetimeDescription,
  lifetimeLabelOf,
  registrationWidth,
  rightX,
  room,
  textGap,
  textX,
  truncate,
  unitDescription,
} from './card.js'
import {unitStatusParts} from './diff.js'
import {LifetimePill, useTextAdvances} from './lifetime-pill.js'
import {unitFacets} from './facets.js'

// A transition's card (`Card`): the kit graph card that the composition and the lifetime bands both draw at a progress.

type ZoneName = 'registration' | 'contract' | 'implementation' | 'whole'

/** The lifetime label's width in card units: a scope name is code, in the monospace font. */
const lifetimeWidth = (unit: DiUnit) => lifetimeLabelOf(unit, unit.lifetime).length * (unit.scope ? advance.key : advance.lifetime)

/**
 * The card's parts, which partition it: the kind line's row is the contract's, but for the lifetime at its right,
 * which is the registration's; the rest is the implementation's (all of it but the lifetime when the implementation
 * is registered as its own type). Each is a path, for its hit area and its tint, drawn under the text and clipped to
 * the card's rounded shape, so it never outlines or overflows the card. A tint is kept `inset` inside the card's
 * sides, within its edge, so the edge stays the card's largest shape and its ring is never covered.
 */
function zonePaths(registration: number | undefined, cardHeight: number, inset = 0): Record<ZoneName, string> {
  const top = -cardHeight / 2
  const [left, right, bottom] = [-halfWidth + inset, halfWidth - inset, top + cardHeight - inset]
  const rect = (x: number, y: number, width: number, height: number) => {
    const [x0, y0] = [Math.max(x, left), Math.max(y, top + inset)]
    const [x1, y1] = [Math.min(x + width, right), Math.min(y + height, bottom)]
    return x1 > x0 && y1 > y0 ? `M${x0} ${y0}H${x1}V${y1}H${x0}Z` : ''
  }
  const lifetime = registration ?? 0
  return {
    registration: rect(halfWidth - lifetime, top, lifetime, headerHeight),
    contract: rect(-halfWidth, top, diMetrics.width - lifetime, headerHeight),
    implementation: rect(-halfWidth, top + headerHeight, diMetrics.width, cardHeight - headerHeight),
    whole:
      rect(-halfWidth, top, diMetrics.width - lifetime, headerHeight) +
      rect(-halfWidth, top + headerHeight, diMetrics.width, cardHeight - headerHeight),
  }
}

function Zone({
  id,
  label,
  d,
  zone,
  selected,
  onSelect,
}: {
  id: string
  label: string
  d: string
  zone: ZoneName
  selected: boolean
  onSelect: () => void
}) {
  const selectControl = useSelectControl()
  // A transparent hit area over the text; its tint is drawn underneath.
  return (
    <path
      className={`di-zone di-zone-${zone}`}
      data-entity-id={id}
      d={d}
      role="button"
      tabIndex={0}
      aria-label={label}
      {...selectControl(selected)}
      onClick={event => {
        event.stopPropagation()
        onSelect()
      }}
      onKeyDown={event => activate(event, onSelect)}
    >
      <title>{label}</title>
    </path>
  )
}

/**
 * Text that differs between the revisions crossfades over the unit's step: the old fades out as the new fades in,
 * a name rising out as the new one rises in from below (the kit's graph cards).
 */
function Crossfade({
  values,
  local,
  rise = 0,
  render,
}: {
  values: readonly [string | undefined, string | undefined]
  local: number
  rise?: number
  render: (value: string, y: number, opacity: number | undefined) => ReactNode
}) {
  const [before, after] = values
  if (before === undefined || after === undefined || before === after || local >= 1) return render((after ?? before)!, 0, undefined)
  if (local <= 0) return render(before, 0, undefined)
  return (
    <>
      {render(before, -rise * local, 1 - local)}
      {render(after, rise * (1 - local), local)}
    </>
  )
}

export function Card({
  frame,
  height,
  emphasis,
  selectedId,
  onSelect,
  clipId,
  inset,
  tintInset,
}: {
  frame: DiUnitFrame
  /** The card's height (see `diCardHeight`). */
  height: number
  /** How far the change border is inset (see `emphasisInset`), so it never reaches past the plain one toward an arrowhead. */
  inset: number
  /** How far the parts' tints are inset: to the strong edge's inner side, so the edge is the card's largest shape. */
  tintInset: number
  emphasis: number
  selectedId: string | null
  onSelect: (id: string) => void
  /** ID of this card's clip path, the card's own rounded shape. */
  clipId: string
}) {
  const unit = frame.unit
  const sides = [frame.before ?? frame.after!, frame.after ?? frame.before!] as const
  // A key or a note (a module, a bean name) beside the implementation gives way to the name: it is cut short first.
  const longest = Math.max(...sides.map(side => side.implementation.length))
  const besideName = (most: number) =>
    Math.max(6, Math.min(most, Math.floor((rightX - textX - textGap - longest * advance.implementation) / advance.key)))
  const key = unit.key ? truncate(unit.key, besideName(10)) : undefined
  const named = !key && unit.registrations <= 1 && unit.note ? truncate(unit.note, besideName(16)) : undefined
  const note = key ? `key ${key}` : unit.registrations > 1 ? `×${unit.registrations}` : (named ?? '')
  const lifetimes = sides.map(side => lifetimeLabelOf(side, side.lifetime)) as [string, string]
  const widest = lifetimes[0].length >= lifetimes[1].length ? lifetimes[0] : lifetimes[1]
  const selectedPart = (id?: string) => !!id && id === selectedId
  const touched = unitParts(unit).some(selectedPart)
  const top = -height / 2
  const registration = unit.registrationId ? registrationWidth(Math.max(...sides.map(lifetimeWidth))) : undefined
  const zones = zonePaths(registration, height)
  const tints = zonePaths(registration, height, tintInset)
  const implementationZone: ZoneName = unit.contract ? 'implementation' : 'whole'
  const selectedZone: ZoneName | undefined = selectedPart(unit.registrationId)
    ? 'registration'
    : selectedPart(unit.serviceId) && unit.contract
      ? 'contract'
      : selectedPart(unit.implementationId) || selectedPart(unit.serviceId)
        ? implementationZone
        : undefined
  const tinted: ZoneName[] = [
    ...(unit.registrationId ? ['registration' as const] : []),
    ...(unit.contract && unit.serviceId ? ['contract' as const] : []),
    implementationZone,
  ]
  const scoped = sides.some(side => side.scope)
  // The pill is as wide as the label shown, and between the two while they crossfade. The labels drawn (both, or one
  // endpoint's) are measured whenever they change, so a seek straight from one endpoint to the other measures the new one.
  const labels = useRef<SVGGElement>(null)
  const crossfading = lifetimes[0] !== lifetimes[1] && frame.local > 0 && frame.local < 1
  const drawn = crossfading ? 'both' : frame.local <= 0 ? 'before' : 'after'
  const advanceOf = useTextAdvances(
    labels,
    '.di-lifetime-label',
    `${lifetimes.join('\n')}\n${drawn}`,
    label => label.length * (sides.find(side => lifetimeLabelOf(side, side.lifetime) === label)?.scope ? advance.key : advance.lifetime),
  )
  const labelAdvance = crossfading
    ? advanceOf(lifetimes[0]) + (advanceOf(lifetimes[1]) - advanceOf(lifetimes[0])) * frame.local
    : advanceOf(lifetimes[frame.local <= 0 ? 0 : 1])
  // A modified card says what changed about it, as its diff card does: "Lifetime changed".
  const status =
    frame.before && frame.after ? unitStatusParts({...frame, facets: unitFacets(frame.before, frame.after), dependencies: []}) : undefined
  return (
    <g
      transform={`translate(${frame.x} ${frame.y})`}
      opacity={frame.opacity}
      data-unit-id={frame.id}
      data-entity-id={frame.id}
      data-projections-unit=""
      className={`di-card ${touched ? 'selected' : ''}`}
    >
      <defs>
        <clipPath id={clipId}>
          <rect className="di-card-clip" x={-halfWidth} y={top} width={diMetrics.width} height={height} rx={cardCornerRadius} />
        </clipPath>
      </defs>
      {unit.registrations > 1 && (
        <rect className="di-card-stack" x={-halfWidth + 6} y={top + 6} width={diMetrics.width} height={height} rx={cardCornerRadius} />
      )}
      <rect
        className="di-card-surface"
        data-projections-edge=""
        x={-halfWidth}
        y={top}
        width={diMetrics.width}
        height={height}
        rx={cardCornerRadius}
      />
      {/* The kit card's change marks: its fill and edge, and its status in the footer band. */}
      <CardChangeMarks
        change={frame}
        classification={classifyChange(frame)}
        parts={status}
        emphasis={emphasis}
        x={-halfWidth}
        y={top}
        width={diMetrics.width}
        height={height}
        inset={inset}
      />
      {/* Parts are tinted, never outlined: hover and focus lightly, selection more, under the text and inside the card's shape. */}
      <g clipPath={`url(#${clipId})`} className="di-tints">
        {tinted
          .filter(zone => zone !== 'registration')
          .map(zone => (
            <path key={zone} className={`di-tint di-tint-${zone}`} d={tints[zone]} />
          ))}
        {selectedZone && selectedZone !== 'registration' && <path className="di-zone-highlight" d={tints[selectedZone]} />}
        {/* The registration's tints are the lifetime pill's own shape. */}
        <LifetimePill
          box={textPill(rightX, top + kindBaseline, labelAdvance, 'end')}
          tint={unit.registrationId ? 'di-tint-registration' : undefined}
          selected={selectedZone === 'registration'}
        />
      </g>

      {unit.contract ? (
        <text className="node-kind di-contract" x={textX} y={top + kindBaseline} {...identifier}>
          {truncate(unit.contract, room('contract', widest, scoped ? 'key' : 'lifetime'))}
        </text>
      ) : (
        <text className="node-kind di-self" x={textX} y={top + kindBaseline}>
          {selfRegistered}
        </text>
      )}
      <LifetimeMark lifetime={frame.lifetime} top={top + markSpan.top} bottom={top + markSpan.bottom} pattern={frame.pattern} />
      <g ref={labels}>
        <Crossfade
          values={lifetimes}
          local={frame.local}
          render={(label, _, opacity) => (
            <text
              key={label}
              className={`node-detail di-lifetime-label ${frame.lifetime}`}
              data-label={label}
              x={rightX}
              y={top + kindBaseline}
              textAnchor="end"
              opacity={opacity}
              {...(sides.find(side => lifetimeLabelOf(side, side.lifetime) === label)?.scope ? identifier : {})}
            >
              {label}
            </text>
          )}
        />
      </g>
      <Crossfade
        values={[sides[0].implementation, sides[1].implementation]}
        local={frame.local}
        rise={8}
        render={(name, rise, opacity) => (
          <text
            key={name}
            className="node-label di-implementation"
            x={textX}
            y={top + labelBaseline + rise}
            opacity={opacity}
            {...identifier}
          >
            {truncate(name, room('implementation', note))}
          </text>
        )}
      />
      {note && (
        <text className="node-detail di-key" x={rightX} y={top + labelBaseline} textAnchor="end">
          {key ? (
            <>
              key <tspan {...identifier}>{key}</tspan>
            </>
          ) : named ? (
            <tspan {...identifier}>{named}</tspan>
          ) : (
            note
          )}
        </text>
      )}

      {unit.contract && unit.serviceId && (
        <Zone
          label={`Inspect contract ${unit.contract}, ${describeChange(frame)}`}
          id={unit.serviceId}
          d={zones.contract}
          zone="contract"
          selected={selectedPart(unit.serviceId)}
          onSelect={() => onSelect(unit.serviceId!)}
        />
      )}
      <Zone
        label={`Inspect implementation ${unit.implementation}, ${unitDescription(unit)}, ${describeChange(frame)}`}
        id={unit.implementationId ?? unit.serviceId ?? unit.id}
        d={zones[implementationZone]}
        zone={implementationZone}
        selected={selectedPart(unit.implementationId)}
        onSelect={() => onSelect(unit.implementationId ?? unit.serviceId ?? unit.id)}
      />
      {unit.registrationId && (
        <Zone
          label={`Inspect registration of ${unit.contract ?? unit.implementation}, ${lifetimeDescription(unit)}, ${describeChange(frame)}`}
          id={unit.registrationId}
          d={zones.registration}
          zone="registration"
          selected={selectedPart(unit.registrationId)}
          onSelect={() => onSelect(unit.registrationId!)}
        />
      )}
    </g>
  )
}
