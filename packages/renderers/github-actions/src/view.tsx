// The workflow as a graph, left to right as github.com draws a run where that fits the stage across at a readable size,
// else top to bottom: what starts it, then a column (or row) of jobs per stage of their `needs`, each card sized to what
// it holds and laid out by the kit's layered layout, with an arrow for every start and every need.
import {useMemo, useRef, useState, type CSSProperties} from 'react'
import {contentStart, focusStart, focusedIds, isChanged, type ScrollStart} from '@githubnext/projections-renderer-kit'
import {
  AbsentDomain,
  EmptyDomain,
  useCoveredPadding,
  useFitScale,
  useOpeningFloor,
  usePaintGate,
  useScrolledPadding,
  useStageZoom,
  type RendererProps,
} from '@githubnext/projections-renderer-kit/react'
import type {Entity, Relationship} from '@githubnext/projections-schemas'
import {sideAbsent, type EntityChange} from '@githubnext/projections-renderer-sdk/presentation'
import type {accepts} from './accepts.js'
import {revision, type Side} from './model.js'
import type {Frame} from './values.js'
import {TriggerCard} from './trigger.js'
import {JobCard} from './job.js'
import {Arrows, changedLinkEnds} from './arrows.js'
import {useCardSizes, useStagePadding, useStageWidth, type Style} from './stage.js'
import {direction} from './direction.js'
import {useGraph} from './graph.js'
import {useChooser, useLayouts} from './layouts.js'
import {comparisonSide} from '@githubnext/projections-renderer-sdk/crossover'
import {centredAcross, openingMargin} from './constants.js'
import {hiddenNeeds} from './scope.js'

/** What the projection describes, for a revision without it (`AbsentDomain`). */
export const subjectNoun = 'workflow'

/**
 * A GitHub Actions workflow, left to right as github.com draws a run, or top to bottom where only that fits the stage
 * across at a readable size (`direction`): a start card for its events and filters, then a column (or row) of cards per
 * stage of the jobs' `needs`, so jobs nothing orders stack in one column (or line up in one row). A job card says what
 * it runs on, its timeout, condition, environment and the actions its steps use, and a matrix job lays its runs out as
 * a grid. In the diff, jobs, needs, events and runs that arrive are highlighted and those that leave are dashed; a
 * side-by-side pane draws its own revision, tinting what differs.
 */
export function WorkflowView(props: RendererProps<typeof accepts>) {
  const {model, comparing, diff} = props
  const side: Side = comparisonSide({comparing, diff, progress: props.progress})
  const graph = useGraph(model, side, comparing)
  // A side of a comparison chooses the way it runs by its diff: both revisions' jobs and needs, as the diff draws them.
  const diffGraph = useGraph(model, comparing && side !== 'diff' ? 'diff' : side, comparing)
  const strength = (row: EntityChange<Entity> | EntityChange<Relationship>) =>
    !comparing || !isChanged(row) ? 0 : props.emphasis(row, row.id)
  const joined = useMemo(() => changedLinkEnds(graph.links, comparing), [graph, comparing])
  const scope = props.scope
  const hidden = useMemo(() => hiddenNeeds(scope, new Set(model.entities.map(row => row.id)), side), [scope, model, side])
  const frame: Frame = {props, side, comparing, strength, joined, hiddenNeeds: hidden}
  const canvas = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const sizes = useCardSizes(canvas, graph)
  // The cards' text is the same whichever way they run, so its floor is known once they are measured.
  const floor = useOpeningFloor(scroller, sizes)
  const chosen = useChooser(graph, diffGraph, sizes, floor, frame)
  const laid = useLayouts(graph, sizes, side, chosen.chooser)
  const stagePadding = useStagePadding()
  const stageWidth = useStageWidth(scroller, graph.nodes.length > 0)
  const chosenFloor = chosen.floor
  const orientation = laid ? direction(laid.widths, stageWidth, stagePadding.x, chosenFloor) : 'horizontal'
  const ready = useMemo(() => laid && {layout: laid.layouts[orientation], sizes: laid.sizes, graph: laid.graph}, [laid, orientation])
  usePaintGate(ready !== undefined || !graph.nodes.length)
  const bounds = ready ? {width: ready.layout.width, height: ready.layout.height} : undefined
  const padding = useCoveredPadding(scroller, bounds, stagePadding)
  // Zoomed in, a content-sized stage grows to the drawn scale (see `FitOptions.drawnScale`).
  const [drawnScale, setDrawnScale] = useState(0)
  const fit = useFitScale(scroller, bounds, {padding, floor, drawnScale})
  const drawnPadding = useScrolledPadding(padding, drawnScale, fit.scale, bounds && {content: bounds.height, view: fit.height})
  // A view that opens at the text floor opens with no card cut at its edges (the kit's `contentStart`): left to right on
  // its top left corner, the first column in view and the top row too; top to bottom on its top row, centred across, as
  // the kit's graph canvas opens. Of the cards the host's focus request names (a job, or a need's two jobs) or a diff's
  // changes, where the view holds them all, else on the most of them, changed jobs first (`focusStart`); else of them all.
  const focus = props.focusRequest
  const start = useMemo((): ScrollStart => {
    if (!ready) return {x: centredAcross, y: 0}
    const boxes = [...ready.layout.points].flatMap(([id, point]) => {
      const size = ready.sizes.get(id)
      return size ? [{id, x: point.x - size.width / 2, y: point.y - size.height / 2, ...size}] : []
    })
    // A diff opens on its changes, unless the host names something to focus.
    const named = focusedIds(model, focus, side === 'diff')
    const cards =
      named &&
      new Set(
        [...named].flatMap(id => {
          const parts = ready.graph.links.filter(link => link.row.id === id)
          return parts.length ? parts.flatMap(link => [link.from, link.to]) : [id]
        }),
      )
    const focused = cards ? boxes.filter(box => cards.has(box.id)) : []
    const area = {x: 0, y: 0, width: ready.layout.width, height: ready.layout.height}
    // On what it focuses, the most of it where it doesn't fit the view (a phone's view of jobs fanning out of a trigger):
    // the most of the jobs it names first (a diff's changed jobs), then of the jobs at the ends of the needs it names.
    const changed = focused.filter(box => named?.has(box.id))
    const align = orientation === 'horizontal' ? 'top-left' : 'centre'
    return focused.length
      ? focusStart({cards: focused, changed}, area, drawnPadding, openingMargin, align, orientation)
      : contentStart(boxes, area, drawnPadding, openingMargin, align)
  }, [ready, drawnPadding, model, focus, side, orientation])
  const {zoom, scale} = useStageZoom(scroller, props.onAction, fit.scale, {floor, start})
  if (drawnScale !== scale) setDrawnScale(scale)
  if (!graph.nodes.length) {
    // A side without the workflow file says the change adds or removes it: it isn't a workflow without jobs.
    const shown = comparing && side !== 'diff' ? side : undefined
    if (side !== 'diff' && sideAbsent(props.presence, shown)) {
      return <AbsentDomain presence={props.presence} side={shown} noun={subjectNoun} />
    }
    return <EmptyDomain title="No jobs">This revision of the workflow declares no jobs.</EmptyDomain>
  }
  const place = (id: string): CSSProperties => {
    const point = ready?.layout.points.get(id)
    const size = sizes?.get(id)
    return point && size ? {left: point.x - size.width / 2, top: point.y - size.height / 2} : {left: 0, top: 0, visibility: 'hidden'}
  }
  const stage: Style = {'--gha-fit-top': `${drawnPadding.top}px`, '--gha-fit-bottom': `${drawnPadding.y}px`}
  return (
    <div className="gha-view" data-side={side}>
      {chosen.measure}
      <div
        className="gha-scroll pk-dot-grid"
        ref={scroller}
        style={stage}
        data-projections-scroll="github-actions"
        role="region"
        aria-label="Scrollable workflow"
        tabIndex={0}
        data-zoom={zoom}
        data-orientation={orientation}
      >
        <div className="gha-zoom" style={bounds ? {width: bounds.width * scale, height: bounds.height * scale} : {}}>
          <div
            ref={canvas}
            className="gha-canvas"
            style={{
              ...(bounds ? {width: bounds.width, height: bounds.height} : {}),
              ...(scale === 1 ? {} : {transform: `scale(${scale})`}),
            }}
            data-scale={scale}
            data-projections-content=""
          >
            {ready && <Arrows layout={ready.layout} sizes={ready.sizes} links={graph.links} side={side} strength={strength} />}
            {graph.nodes.map(row => (
              <ul key={row.id} className="gha-node" data-gha-node={row.id} style={place(row.id)}>
                {revision(row, side).kind === 'trigger' ? <TriggerCard row={row} frame={frame} /> : <JobCard row={row} frame={frame} />}
              </ul>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
