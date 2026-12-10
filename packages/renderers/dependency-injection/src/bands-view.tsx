// The lifetime bands view (the `layout` control's `lifetimes`): the transition and the diff, each card in the band of
// its lifetime, with the bands behind them, the outline a moved card leaves, and captive dependencies marked.
import {useId, useMemo, useRef, useState, type CSSProperties, type RefObject} from 'react'
import {identifier} from '@githubnext/projections-renderer-sdk/presentation'
import {cardBorderOutset, cardFooterHeight, contentStart, emphasisInset, type RendererLegend} from '@githubnext/projections-renderer-kit'
import {
  EdgeOrigins,
  EmptyDomain,
  cardCornerRadius,
  useBorderWidths,
  useCoveredPadding,
  useDrawnPart,
  useFitScale,
  useLegend,
  useOpeningFloor,
  useScrolledPadding,
  useStageZoom,
  type RendererProps,
} from '@githubnext/projections-renderer-kit/react'
import type {accepts} from './accepts.js'
import {captiveLegendItem} from './captive.js'
import {createBandDiff, createBandTransition, type BandGhost, type BandLinkRoute} from './band-frames.js'
import {
  CapNotice,
  LifetimeMark,
  LinkView,
  RaisedLinks,
  diLegend,
  kindBaseline,
  labelBaseline,
  lifetimeLabelOf,
  linkOrigins,
  rightX,
  room,
  textX,
  truncate,
  useDiPadding,
} from './card.js'
import {bandLabel, bandMargin, captiveMarkRadius, faint, ghostReveal} from './constants.js'
import {DiffCard, unitTone} from './diff.js'
import {diffDrawn, transitionDrawn} from './drawn.js'
import {lifetimeNames} from './facets.js'
import {diCardHeight, diMetrics, halfWidth, selfRegistered} from './geometry.js'
import {lifetimeMark, lifetimePattern, markSpan} from './lifetime-mark.js'
import type {BandLayout} from './lifetime-bands.js'
import {unitParts, type DiUnit, type Lifetime} from './model.js'
import {Card} from './transition-card.js'
import type {DiLinkFrame} from './transition.js'

/** What each band holds, in words, under its name. */
const bandMeanings: Record<Lifetime, string> = {
  singleton: 'One for the application',
  scoped: 'One per scope',
  transient: 'New on every injection',
  unknown: 'No registration resolves it',
}

/**
 * The legend: the composition's, then the captive dependency's line when either revision draws one, and the outline a
 * moved card leaves when one moves. Drawn alike at every progress.
 */
export function bandLegend(base: RendererLegend, captive: boolean, moved: boolean): RendererLegend {
  return {
    items: [
      ...base.items,
      ...(captive ? [captiveLegendItem] : []),
      ...(moved
        ? [{label: 'Where a service was before its lifetime changed', token: 'color-fg-muted' as const, shape: 'dashed' as const}]
        : []),
    ],
  }
}

/** Where the fit's padding puts the composition: the kit's `--pk-fit-top` and `--pk-fit-bottom`. */
function fitStyle(padding: {top: number; y: number}): CSSProperties & Record<'--pk-fit-top' | '--pk-fit-bottom', string> {
  return {'--pk-fit-top': `${padding.top}px`, '--pk-fit-bottom': `${padding.y}px`}
}

/** The bands behind the cards: a row for each lifetime, named at its left with its mark and what it holds. */
function BandBackdrop({layout}: {layout: BandLayout}) {
  // The mark is drawn where a card draws it, `lifetimeMark.x` from its centre: moved to the label's left.
  const markShift = bandLabel.markX + lifetimeMark.width / 2 - lifetimeMark.x
  return (
    <g className="di-bands" aria-hidden="true">
      {layout.bands.map(band => (
        <g key={band.lifetime} className={`di-band ${band.lifetime}`} data-band={band.lifetime}>
          <rect
            className="di-band-surface"
            x={layout.bounds.x - bandMargin / 2}
            y={band.top}
            width={layout.bounds.width + bandMargin}
            height={band.bottom - band.top}
            rx={cardCornerRadius}
          />
          <g transform={`translate(${markShift} 0)`}>
            <LifetimeMark
              lifetime={band.lifetime}
              top={band.contentTop}
              bottom={band.contentTop + bandLabel.markHeight}
              pattern={lifetimePattern(band.lifetime, bandLabel.markHeight)}
            />
          </g>
          <text className="di-band-name" x={bandLabel.textX} y={band.contentTop + bandLabel.name}>
            {lifetimeNames[band.lifetime]}
          </text>
          <text className="di-band-note" x={bandLabel.textX} y={band.contentTop + bandLabel.meaning}>
            {bandMeanings[band.lifetime]}
          </text>
          {band.scope && (
            <text className="di-band-scope" x={bandLabel.textX} y={band.contentTop + bandLabel.scope} {...identifier}>
              {band.scope}
            </text>
          )}
        </g>
      ))}
    </g>
  )
}

/** The outline a card leaves in the band it moved from: dotted, its Before self, and where it went. */
function GhostCard({ghost, opacity}: {ghost: BandGhost; opacity: number}) {
  if (opacity <= faint) return null
  const {box, unit} = ghost
  const label = lifetimeLabelOf(unit, unit.lifetime)
  return (
    <g
      className="di-ghost"
      transform={`translate(${box.x + halfWidth} ${box.y})`}
      opacity={opacity}
      aria-hidden="true"
      data-ghost-of={ghost.id}
    >
      <rect className="di-ghost-edge" x={-halfWidth} y={0} width={diMetrics.width} height={box.height} rx={cardCornerRadius} />
      <LifetimeMark
        lifetime={unit.lifetime}
        top={markSpan.top}
        bottom={markSpan.bottom}
        pattern={lifetimePattern(unit.lifetime, markSpan.bottom - markSpan.top)}
      />
      <text className="node-kind" x={textX} y={kindBaseline} {...(unit.contract ? identifier : {})}>
        {unit.contract ? truncate(unit.contract, room('contract', label, 'lifetime')) : selfRegistered}
      </text>
      <text className="node-detail" x={rightX} y={kindBaseline} textAnchor="end">
        {label}
      </text>
      <text className="node-label di-ghost-name" x={textX} y={labelBaseline} {...identifier}>
        {truncate(unit.implementation, room('implementation'))}
      </text>
      <text className="di-ghost-status" x={0} y={box.height - cardFooterHeight / 2} textAnchor="middle" dominantBaseline="central">
        Moved to {lifetimeNames[ghost.to]}
      </text>
    </g>
  )
}

/** A captive dependency's mark on its arrow: the error glyph in the removed hue, as captive as the arrow is. */
function CaptiveMarks({
  links,
  routes,
  captiveOf,
}: {
  links: readonly DiLinkFrame[]
  routes: ReadonlyMap<string, BandLinkRoute>
  captiveOf: (link: DiLinkFrame) => number
}) {
  return (
    <g className="di-captive-marks" aria-hidden="true">
      {links.map(link => {
        const strength = captiveOf(link)
        const route = routes.get(link.key)
        if (strength <= faint || !route) return null
        return (
          <g
            key={link.key}
            className="di-captive-mark"
            transform={`translate(${route.mark.x} ${route.mark.y})`}
            opacity={strength * link.opacity}
          >
            <circle r={captiveMarkRadius} />
            <path d="M0,-3.6 V0.9 M0,3.3 V3.5" />
          </g>
        )
      })}
    </g>
  )
}

/** A link's route before it has one: none, drawn nowhere. */
const noRoute: BandLinkRoute = {d: '', start: {x: 0, y: 0}, base: {x: 0, y: 0}, end: {x: 0, y: 0}, mark: {x: 0, y: 0}}

/**
 * How strongly a moved card's outline is drawn: with its card's change emphasis, whole by a quarter of the way through
 * its move (`ghostReveal`), as the card leaves it.
 */
function ghostOpacity<T>(ghost: BandGhost, unit: T | undefined, emphasisOf: (unit: T) => number): number {
  return unit === undefined ? 0 : Math.min(1, ghost.local * ghostReveal) * emphasisOf(unit)
}

/** Why a link is captive, for its accessible name: which card keeps which past its scope. */
function captiveNote(from: DiUnit | undefined, to: DiUnit | undefined): string | undefined {
  if (!from || !to) return undefined
  return `captive: the singleton ${from.implementation} keeps one scoped ${to.contract ?? to.implementation} past its scope`
}

/** The framing both band views share: the bands' bounds, fitted, with the kit's zoom. */
function useBandFraming(scroller: RefObject<HTMLDivElement | null>, layout: BandLayout, key: unknown, onAction: RendererProps['onAction']) {
  const bounds = useMemo(
    () => ({
      x: layout.bounds.x - bandMargin,
      y: layout.bounds.y - bandMargin,
      width: layout.bounds.width + 2 * bandMargin,
      height: layout.bounds.height + 2 * bandMargin,
    }),
    [layout],
  )
  const floor = useOpeningFloor(scroller, key)
  const padding = useCoveredPadding(scroller, bounds, useDiPadding())
  const [drawnScale, setDrawnScale] = useState(0)
  const fit = useFitScale(scroller, bounds, {padding, floor, drawnScale})
  const drawnPadding = useScrolledPadding(padding, drawnScale, fit.scale, {content: bounds.height, view: fit.height})
  // Opens at the bands' top left, where the longest-lived band is named, from the layout alone.
  const start = useMemo(() => {
    const cards = [...layout.slots.values()].flatMap(slot => [slot.before, slot.after].filter(box => box !== undefined))
    // The bands' names count as content, so a view that opens at the text floor opens on them, not past them.
    const names = layout.bands.map(band => ({
      x: bandLabel.markX,
      y: band.contentTop,
      width: layout.gutter.right - bandLabel.markX,
      height: bandLabel.scope,
    }))
    return contentStart([...names, ...cards], bounds, drawnPadding)
  }, [layout, bounds, drawnPadding])
  const {zoom, scale} = useStageZoom(scroller, onAction, fit.scale, {floor, start})
  if (drawnScale !== scale) setDrawnScale(scale)
  return {bounds, drawnPadding, zoom, scale}
}

/** The transition in lifetime bands (`createBandTransition`): a card whose lifetime changes moves between bands. */
export function BandTransitionView({
  model,
  comparing,
  schedule,
  progress,
  emphasis: emphasize,
  selectedId,
  hoveredId,
  onSelect,
  reportLegend,
  onAction,
}: RendererProps<typeof accepts>) {
  const scroller = useRef<HTMLDivElement>(null)
  // Arrowheads stop on the outer edge of their target card's border.
  const borders = useBorderWidths(scroller)
  const outset = cardBorderOutset(borders)
  const transition = useMemo(
    () => createBandTransition(model, schedule, diCardHeight(comparing), outset),
    [model, schedule, comparing, outset],
  )
  const base = transition.base
  const legend = useMemo(
    () => bandLegend(diLegend(base.runtimeResolution, base.aliases), transition.captive, transition.scene.moved.size > 0),
    [base, transition],
  )
  useLegend(reportLegend, legend)
  const frame = transition(progress)
  const markerId = useId().replaceAll(':', '')
  const units = frame.units
  const shown = new Set(units.map(unit => unit.id))
  const links = frame.links.filter(link => shown.has(link.fromId) && shown.has(link.toId))
  useDrawnPart(transitionDrawn(units, links))
  const ringed = [hoveredId, selectedId]
  ringed.push(...units.filter(unit => ringed.some(id => id !== null && unitParts(unit.unit).includes(id))).map(unit => unit.id))
  const selectedUnits = new Set(units.filter(unit => selectedId !== null && unitParts(unit.unit).includes(selectedId)).map(unit => unit.id))
  const byId = new Map(units.map(unit => [unit.id, unit]))
  const captiveOf = (link: DiLinkFrame) => frame.captive.get(link.key) ?? 0
  const emphasisOf = (link: DiLinkFrame) => emphasize(link, base.linkStepRow(link.key))
  const layout = transition.scene.layout
  const {bounds, drawnPadding, zoom, scale} = useBandFraming(scroller, layout, transition, onAction)
  return (
    <div className="di-view" data-layout="lifetimes">
      <CapNotice drawn={base.drawn} total={base.total} changesLeftOut={base.changesLeftOut} />
      <div
        className="di-scroll pk-dot-grid"
        ref={scroller}
        style={fitStyle(drawnPadding)}
        data-projections-scroll="dependency-injection"
        role="region"
        aria-label="Scrollable dependency composition in lifetime bands"
        tabIndex={0}
        data-zoom={zoom}
      >
        {!units.length ? (
          <EmptyDomain title="No registrations at this point">Move the transition to see the container.</EmptyDomain>
        ) : (
          <svg
            className="di-canvas"
            role="group"
            aria-label={`Dependency injection composition in lifetime bands, ${units.length} registrations`}
            viewBox={`${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`}
            data-scale={scale}
            style={{width: bounds.width * scale, height: bounds.height * scale, visibility: scale ? undefined : 'hidden'}}
          >
            <BandBackdrop layout={layout} />
            {frame.ghosts.map(ghost => (
              <GhostCard
                key={ghost.id}
                ghost={ghost}
                opacity={ghostOpacity(ghost, byId.get(ghost.id), unit => emphasize(unit, base.stepRow(ghost.id)))}
              />
            ))}
            {units.map((unit, index) => (
              <Card
                key={unit.id}
                frame={unit}
                height={base.height}
                selectedId={selectedId}
                onSelect={onSelect}
                clipId={`${markerId}-card-${index}`}
                inset={emphasisInset(borders)}
                tintInset={emphasisInset(borders) + borders.strong / 2}
                emphasis={emphasize(unit, base.stepRow(unit.id))}
              />
            ))}
            {links.map(link => (
              <LinkView
                key={link.key}
                link={link}
                route={frame.routes.get(link.key) ?? noRoute}
                markerId={markerId}
                emphasis={emphasisOf(link)}
                labelled={selectedUnits.has(link.fromId) || selectedUnits.has(link.toId)}
                selectedId={selectedId}
                onSelect={onSelect}
                captive={captiveOf(link)}
                note={captiveOf(link) > 0 ? captiveNote(byId.get(link.fromId)?.unit, byId.get(link.toId)?.unit) : undefined}
              />
            ))}
            <RaisedLinks
              links={links}
              routes={frame.routes}
              markerId={markerId}
              ringed={ringed}
              emphasisOf={emphasisOf}
              captiveOf={captiveOf}
            />
            <EdgeOrigins edges={linkOrigins(links, frame.routes, emphasisOf, captiveOf)} />
            <CaptiveMarks links={links} routes={frame.routes} captiveOf={captiveOf} />
          </svg>
        )}
      </div>
    </div>
  )
}

/** Diff mode in lifetime bands (`createBandDiff`): each card in its After band, an outline where a moved one was. */
export function BandDiffView({model, emphasis, selectedId, hoveredId, onSelect, reportLegend, onAction}: RendererProps<typeof accepts>) {
  const scroller = useRef<HTMLDivElement>(null)
  const borders = useBorderWidths(scroller)
  const outset = cardBorderOutset(borders)
  const band = useMemo(() => createBandDiff(model, outset), [model, outset])
  const {diff, scene, routes, captive} = band
  const legend = useMemo(
    () =>
      bandLegend(
        diLegend(diff.runtimeResolution, diff.aliases),
        [...captive.values()].some(value => value > 0),
        scene.moved.size > 0,
      ),
    [diff, captive, scene],
  )
  useLegend(reportLegend, legend)
  const markerId = useId().replaceAll(':', '')
  const units = diff.units
  const links = diff.links
  useDrawnPart(diffDrawn(units, links, unit => Boolean(unitTone(unit))))
  const ringed = [hoveredId, selectedId]
  ringed.push(...units.filter(unit => ringed.some(id => id !== null && unitParts(unit.unit).includes(id))).map(unit => unit.id))
  const selectedUnits = new Set(units.filter(unit => selectedId !== null && unitParts(unit.unit).includes(selectedId)).map(unit => unit.id))
  const byId = new Map(units.map(unit => [unit.id, unit]))
  const captiveOf = (link: DiLinkFrame) => captive.get(link.key) ?? 0
  const emphasisOf = (link: DiLinkFrame) => emphasis(link, link.id)
  const {bounds, drawnPadding, zoom, scale} = useBandFraming(scroller, scene.layout, band, onAction)
  return (
    <div className="di-view" data-diff="" data-layout="lifetimes">
      <CapNotice drawn={diff.units.length} total={diff.total} changesLeftOut={diff.changesLeftOut} />
      <div
        className="di-scroll pk-dot-grid"
        ref={scroller}
        style={fitStyle(drawnPadding)}
        data-projections-scroll="dependency-injection"
        role="region"
        aria-label="Scrollable dependency composition in lifetime bands"
        tabIndex={0}
        data-zoom={zoom}
      >
        <svg
          className="di-canvas"
          role="group"
          aria-label={`Dependency injection composition in lifetime bands, both revisions, ${units.length} registrations`}
          viewBox={`${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`}
          data-scale={scale}
          style={{width: bounds.width * scale, height: bounds.height * scale, visibility: scale ? undefined : 'hidden'}}
        >
          <BandBackdrop layout={scene.layout} />
          {band.ghosts.map(ghost => (
            <GhostCard key={ghost.id} ghost={ghost} opacity={ghostOpacity(ghost, byId.get(ghost.id), unit => emphasis(unit, ghost.id))} />
          ))}
          {units.map((unit, index) => (
            <DiffCard
              key={unit.id}
              unit={unit}
              diff={diff}
              emphasis={emphasis}
              selectedId={selectedId}
              onSelect={onSelect}
              clipId={`${markerId}-card-${index}`}
              inset={emphasisInset(borders)}
              fillInset={emphasisInset(borders) + borders.strong / 2}
            />
          ))}
          {links.map(link => (
            <LinkView
              key={link.key}
              link={link}
              route={routes.get(link.key) ?? noRoute}
              markerId={markerId}
              emphasis={emphasisOf(link)}
              labelled={selectedUnits.has(link.fromId) || selectedUnits.has(link.toId)}
              selectedId={selectedId}
              onSelect={onSelect}
              diff
              captive={captiveOf(link)}
              note={captiveOf(link) > 0 ? captiveNote(byId.get(link.fromId)?.unit, byId.get(link.toId)?.unit) : undefined}
            />
          ))}
          <RaisedLinks
            links={links}
            routes={routes}
            markerId={markerId}
            ringed={ringed}
            emphasisOf={emphasisOf}
            captiveOf={captiveOf}
            diff
          />
          <EdgeOrigins edges={linkOrigins(links, routes, emphasisOf, captiveOf)} />
          <CaptiveMarks links={links} routes={routes} captiveOf={captiveOf} />
        </svg>
      </div>
    </div>
  )
}
