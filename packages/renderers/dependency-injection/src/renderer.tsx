import {useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties} from 'react'
import {cardBorderOutset, emphasisInset, contentStart, type ScrollStart} from '@githubnext/projections-renderer-kit'
import {
  EdgeOrigins,
  EmptyDomain,
  useBorderWidths,
  useCoveredPadding,
  useScrolledPadding,
  useFitScale,
  useDrawnPart,
  useLegend,
  useOpeningFloor,
  useStageZoom,
  type RendererProps,
} from '@githubnext/projections-renderer-kit/react'
import {unitParts} from './model.js'
import {createDiTransition} from './transition.js'
import {diCardHeight, diMetrics} from './geometry.js'
import {LinkView, RaisedLinks, linkOrigins, diLegend, useDiPadding, CapNotice, halfWidth, routeLinks} from './card.js'
import {DiffView} from './diff.js'
import {Card} from './transition-card.js'
import {BandDiffView, BandTransitionView} from './bands-view.js'
import {diLayoutOf} from './lifetime-bands.js'
import {transitionDrawn} from './drawn.js'
import type {accepts} from './accepts.js'

export {diLegend} from './card.js'
export {diUnitLimit} from './constants.js'
export {layoutControl} from './lifetime-bands.js'

export {lifetimeNames} from './facets.js'

/**
 * The composition: a static union of both revisions in diff mode (see
 * `DiffView`), otherwise the transition at the host's progress. The Layout
 * setting's lifetime bands (`layoutControl`) draw both in a row per lifetime.
 */
export function DependencyInjectionRenderer(props: RendererProps<typeof accepts>) {
  if (diLayoutOf(props.controls) === 'lifetimes') {
    return props.diff && props.comparing ? <BandDiffView {...props} /> : <BandTransitionView {...props} />
  }
  return props.diff && props.comparing ? <DiffView {...props} /> : <TransitionView {...props} />
}

function TransitionView({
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
  const transition = useMemo(() => createDiTransition(model, schedule, diCardHeight(comparing)), [model, schedule, comparing])
  const legend = useMemo(
    () => diLegend(transition.runtimeResolution, transition.aliases),
    [transition.runtimeResolution, transition.aliases],
  )
  useLegend(reportLegend, legend)
  const frame = transition(progress)
  const markerId = useId().replaceAll(':', '')
  // Cards never move, so each arrow is routed once, around every card either
  // revision shows: a route never changes while scrubbing and never crosses a
  // card that fades in later. Both revisions also reserve ports, so a lone
  // arrow keeps its centered attachment whichever stage is showing.
  const scroller = useRef<HTMLDivElement>(null)
  // Arrowheads stop on the outer edge of their target card's border.
  const borders = useBorderWidths(scroller)
  const outset = cardBorderOutset(borders)
  const routes = useMemo(
    () =>
      routeLinks(
        new Map(
          transition.endpoints.units.map(unit => [
            unit.id,
            {x: unit.x - halfWidth, y: unit.y - transition.height / 2, width: diMetrics.width, height: transition.height},
          ]),
        ),
        transition.endpoints.links,
        outset,
      ),
    [transition, outset],
  )
  // At most `diUnitLimit` units, chosen before the layout (`diCap`).
  const units = frame.units
  const shown = new Set(units.map(unit => unit.id))
  const links = frame.links.filter(link => shown.has(link.fromId) && shown.has(link.toId))
  useDrawnPart(transitionDrawn(units, links))
  // Ringed: the hovered and selected IDs, and the card a ringed part (a registration, an implementation) belongs to.
  const ringed = [hoveredId, selectedId]
  ringed.push(...units.filter(unit => ringed.some(id => id !== null && unitParts(unit.unit).includes(id))).map(unit => unit.id))
  const selectedUnits = new Set(
    frame.units.filter(unit => selectedId !== null && unitParts(unit.unit).includes(selectedId)).map(unit => unit.id),
  )

  // Framing covers both endpoints, so the composition never zooms while scrubbing.
  const bounds = useMemo(() => {
    const points = transition.endpoints.units
    if (!points.length) return {x: 0, y: 0, width: 960, height: 420}
    const xs = points.map(unit => unit.x)
    const ys = points.map(unit => unit.y)
    const x = Math.min(...xs) - halfWidth - 28
    const y = Math.min(...ys) - transition.height / 2 - 28
    return {x, y, width: Math.max(...xs) + halfWidth + 28 - x, height: Math.max(...ys) + transition.height / 2 + 28 - y}
  }, [transition])

  // Fills the frame and opens with the whole composition fitted, centred and never magnified, unless that would draw
  // its text below the kit's opening floor: then it opens at the floor, on its root, and scrolls. Zoom enlarges it,
  // keeping the middle (the spine) in view. Both endpoints share the framing and the floor.
  const floor = useOpeningFloor(scroller, transition)
  const padding = useCoveredPadding(scroller, bounds, useDiPadding())
  // Zoomed in, a content-sized stage grows to the drawn scale (see `FitOptions.drawnScale`).
  const [drawnScale, setDrawnScale] = useState(0)
  const fit = useFitScale(scroller, bounds, {padding, floor, drawnScale})
  // The padding as drawn (more under a cover once it scrolls): the opening view is placed in it.
  const drawnPadding = useScrolledPadding(padding, drawnScale, fit.scale, {content: bounds.height, view: fit.height})
  // The composition hangs from its root, centred at the top: a view that opens at the text floor opens there, on the
  // cards drawn when it is placed, with no card cut at its left edge (see `contentStart`).
  const drawn = useRef(units)
  useLayoutEffect(() => {
    drawn.current = units
  })
  const start = useMemo(
    (): ScrollStart => view =>
      contentStart(
        drawn.current.map(unit => ({
          x: unit.x - halfWidth,
          y: unit.y - transition.height / 2,
          width: diMetrics.width,
          height: transition.height,
        })),
        bounds,
        drawnPadding,
        12,
        'centre',
      )(view),
    [bounds, transition, drawnPadding],
  )
  const {zoom, scale} = useStageZoom(scroller, onAction, fit.scale, {floor, start})
  if (drawnScale !== scale) setDrawnScale(scale)

  return (
    <div className="di-view">
      <CapNotice drawn={transition.drawn} total={transition.total} changesLeftOut={transition.changesLeftOut} />
      <div
        className="di-scroll pk-dot-grid"
        ref={scroller}
        style={{'--pk-fit-top': `${drawnPadding.top}px`, '--pk-fit-bottom': `${drawnPadding.y}px`} as CSSProperties}
        data-projections-scroll="dependency-injection"
        role="region"
        aria-label="Scrollable dependency composition"
        tabIndex={0}
        data-zoom={zoom}
      >
        {!units.length ? (
          <EmptyDomain title="No registrations at this point">Move the transition to see the container.</EmptyDomain>
        ) : (
          <svg
            className="di-canvas"
            role="group"
            aria-label={`Dependency injection composition, ${units.length} registrations`}
            viewBox={`${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`}
            data-scale={scale}
            style={{width: bounds.width * scale, height: bounds.height * scale, visibility: scale ? undefined : 'hidden'}}
          >
            {units.map((unit, index) => (
              <Card
                key={unit.id}
                frame={unit}
                height={transition.height}
                selectedId={selectedId}
                onSelect={onSelect}
                clipId={`${markerId}-card-${index}`}
                inset={emphasisInset(borders)}
                tintInset={emphasisInset(borders) + borders.strong / 2}
                emphasis={emphasize(unit, transition.stepRow(unit.id))}
              />
            ))}
            {links.map(link => (
              <LinkView
                key={link.key}
                link={link}
                route={routes.get(link.key)!}
                markerId={markerId}
                emphasis={emphasize(link, transition.linkStepRow(link.key))}
                labelled={selectedUnits.has(link.fromId) || selectedUnits.has(link.toId)}
                selectedId={selectedId}
                onSelect={onSelect}
              />
            ))}
            <RaisedLinks
              links={links}
              routes={routes}
              markerId={markerId}
              ringed={ringed}
              emphasisOf={link => emphasize(link, transition.linkStepRow(link.key))}
            />
            <EdgeOrigins edges={linkOrigins(links, routes, link => emphasize(link, transition.linkStepRow(link.key)))} />
          </svg>
        )}
      </div>
    </div>
  )
}
