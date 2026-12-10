// The graph drawn for one laid-out transition.
import {useMemo, useRef, useState, type CSSProperties} from 'react'
import {entityLabels, keyed} from '@githubnext/projections-renderer-sdk/presentation'
import type {RendererFocus} from '@githubnext/projections-renderer-sdk/protocol'
import {emphasisInset} from '../../border.js'
import {Notice, StatusNotice} from '../components.js'
import type {GraphCap} from '../../graph-canvas/cap.js'
import {drawing, type LaidOutGraphProps} from './drawing.js'
import {useFraming, useGraphZoom} from './framing.js'
import {focusArea, type FocusArea} from '../../graph-canvas/focus.js'
import {boundariesHoldingChanges} from '../../graph-canvas/holds-changes.js'
import {EntityCard} from './entity-card.js'
import {GraphFooter} from './graph-footer.js'
import {EdgeOrigins} from './edge-origins.js'
import {Arrowheads, drawnLinks, GraphLink, linkRecedes, RaisedLink, raisedLinks} from './graph-link.js'
import {GroupNode} from './group-node.js'
import {BlockTray} from './block-tray.js'
import type {TransitionEdge} from '../../graph-transition.js'
import {provisional, useViewChange, type Drawn} from './moving-view.js'
import {useAnchoredScroll} from './anchored-scroll.js'
import {shownIn, useOpenedView} from './opened-view.js'
import {useSelectable} from '../shell/frame.js'
import {useDrawnPart} from '../drawn-report.js'
import {changedEnds, drawnSize} from '../../drawn.js'

export function LaidOutGraph(props: LaidOutGraphProps) {
  const {progress, onSelect, comparing, transition, orientation, cap} = props
  // Where nothing can be selected, the footer strip is never drawn: every pane of the view keeps the same room.
  const selectable = useSelectable()
  const diff = props.diff && props.comparing
  // One frame per progress: what was drawn last (below) compares frames by identity.
  const target = useMemo(() => (diff ? transition.diff : transition(progress)), [diff, transition, progress])
  const {framing, bounds, flush} = useFraming(transition, diff)
  const scroller = useRef<HTMLDivElement>(null)
  // What was drawn last, as of the last render: a new view moves from it.
  const [drawnLast, setDrawnLast] = useState<Drawn>()
  // The synthetic relationships under the pointer and under keyboard focus, by key: the SDK rings only entities.
  const [pointed, setPointed] = useState<string | null>(null)
  const [focused, setFocused] = useState<string | null>(null)
  // The scope the layout shows: changing it (Changes and All) moves the cards between the two layouts.
  // Before the host's filter, every item is drawn provisionally: the first scope it chooses is drawn at once.
  const scopeKey = props.filtered === false ? provisional : props.scope ? `changes:${props.scope.shown.size}` : 'all'
  const {frame, hold, overflow, change} = useViewChange(
    scroller,
    drawnLast,
    props.anchor,
    transition,
    target,
    props.reducedMotion,
    scopeKey,
  )
  // What the graph draws once settled, after its folds, scope and cap: the target frame's cards and boundaries that
  // show, each a change when changed, holding changes folded into it, or joined by a changed relationship it draws.
  const {holdsChanges} = props
  useDrawnPart(
    useMemo(() => {
      const ends = changedEnds(target.edges.filter(edge => edge.opacity > 0 && !edge.containment))
      return drawnSize(
        target.nodes.filter(node => node.opacity > 0),
        id => ends.has(id) || (holdsChanges?.(id) ?? false),
      )
    }, [target, holdsChanges]),
  )
  const nodes = frame.nodes
  const nodeById = new Map(nodes.map(node => [node.id, node]))
  // A relationship's endpoints are named from the revision it comes from.
  const labelsIn = useMemo(() => ({before: entityLabels(props.model.before), after: entityLabels(props.model.after)}), [props.model])
  const edges = frame.edges.filter(edge => !edge.containment && nodeById.has(edge.fromId) && nodeById.has(edge.toId))
  const shared = edges.filter(edge => edge.shared)
  const [sharedOpen, setSharedOpen] = useState(false)
  const inspectEdge = (edge: TransitionEdge) => {
    if (edge.shared) setSharedOpen(true)
    else onSelect(edge.id)
  }
  const shown = props.scope?.shown
  // A layout drawn while the current props are laid out may hold items the new focus doesn't name, or more: framing
  // that focus within it would zoom the old drawing past its fit. Until its own layout arrives, it keeps the focus it
  // opened on, so its view doesn't move.
  const stale = props.stale === true
  const [opened, setOpened] = useState<{area: FocusArea | undefined; request: RendererFocus | undefined}>()
  const kept = stale ? opened : undefined
  const request = kept ? kept.request : props.focusRequest
  const area = useMemo(
    () => (kept ? kept.area : focusArea(transition, diff, props.model, request, shown)),
    [kept, transition, diff, props.model, request, shown],
  )
  if (!stale && (!opened || opened.area !== area || opened.request !== request)) setOpened({area, request})
  const drawn = nodes.map(node => ({x: node.x - node.width / 2, y: node.y - node.height / 2, width: node.width, height: node.height}))
  const {zoom, scale, borders, keep, top, bottom, moved} = useGraphZoom(
    scroller,
    framing,
    bounds,
    props.onAction,
    {area, request},
    orientation,
    drawn,
    hold,
  )
  if (drawnLast?.transition !== transition || drawnLast.target !== target || drawnLast.bounds !== bounds || drawnLast.scale !== scale) {
    setDrawnLast({transition, target, bounds, scale})
  }
  useAnchoredScroll(scroller, change, transition, target, bounds, scale, keep)
  // Opened on one item, until the person moves the view, only what the view shows whole is drawn, and the relationships
  // between what it draws: a line whose other end is out of view is just a line.
  const item = request?.id
  const onItem = item !== undefined && !moved
  const view = useOpenedView(scroller, onItem, bounds, scale)
  const inView = shownIn({nodes, edges, junctions: frame.junctions}, view, scale, item)
  const draw = drawing(props, diff, emphasisInset(borders), borders.normal, selectable)
  const caption = props.focus ? props.focus.label : ''
  const blockOf = new Map(frame.blocks.flatMap(block => block.members.map(id => [id, block] as const)))
  const links = drawnLinks(inView.edges, nodeById, draw, labelsIn, borders, blockOf)
  const hot = new Set([pointed, focused].filter(key => key !== null))
  // Sets a key while it is entered and clears it when the same one is left.
  const track = (set: typeof setPointed, key: string) => (entered: boolean) =>
    set(current => (entered ? key : current === key ? null : current))
  const holding = boundariesHoldingChanges(nodes, edges, props.emphasis)
  return (
    <div className="graph-container" data-diff={diff ? '' : undefined}>
      <div
        className="graph-scroll pk-dot-grid"
        data-projections-scroll="graph"
        role="region"
        aria-label="Scrollable graph"
        tabIndex={0}
        ref={scroller}
        data-zoom={zoom}
        style={{'--pk-fit-top': `${top}px`, '--pk-fit-bottom': `${bottom}px`} as CSSProperties}
      >
        {!nodes.length ? (
          <div className="empty-state" role="status">
            <h3>{comparing ? 'No entities at this point' : 'No entities to show'}</h3>
            <p>{comparing ? 'Move the timeline to see the other state.' : 'This extraction has no entities.'}</p>
          </div>
        ) : (
          <svg
            className="graph"
            role="group"
            aria-label={`Graph, ${nodes.length} entities`}
            data-orientation={orientation}
            viewBox={`${bounds.minX} ${bounds.minY} ${bounds.width} ${bounds.height}`}
            data-scale={scale}
            style={{
              width: `${bounds.width * scale}px`,
              height: `${bounds.height * scale}px`,
              visibility: scale ? undefined : 'hidden',
              // Flush with the host's stage inset, strokes past the outermost cards draw in the drawing's padding.
              ...(overflow || flush ? {overflow: 'visible'} : {}),
            }}
          >
            {inView.nodes
              .filter(node => node.group)
              .map(node => (
                <GroupNode key={node.id} node={node} drawing={draw} holdsChanges={holding.has(node.id)} />
              ))}
            {frame.blocks.map(block => (
              <BlockTray key={block.key} block={block} nodes={nodeById} drawing={draw} />
            ))}
            {links.map(link => {
              const synthetic = draw.props.synthetic?.(link.edge.id) ?? false
              return (
                <GraphLink
                  key={link.edge.key}
                  link={link}
                  drawing={draw}
                  sharedOpen={sharedOpen}
                  inspect={inspectEdge}
                  hot={hot.has(link.edge.key)}
                  {...(synthetic ? {onPointer: track(setPointed, link.edge.key), onFocusChange: track(setFocused, link.edge.key)} : {})}
                />
              )
            })}
            <g className="graph-links-raised" aria-hidden="true">
              {raisedLinks(links, draw, hot).map(link => (
                <RaisedLink key={link.edge.key} link={link} drawing={draw} hot={hot.has(link.edge.key)} />
              ))}
            </g>
            {keyed(inView.junctions, point => `${point.x},${point.y}`).map(([key, point]) => (
              <circle key={key} className="graph-junction" cx={point.x} cy={point.y} r="2.5" aria-hidden="true" />
            ))}
            {inView.nodes
              .filter(node => !node.group)
              .map(node => (
                <EntityCard key={node.id} node={node} drawing={draw} />
              ))}
            <Arrowheads links={links} drawing={draw} junctions={frame.junctions} hot={hot} />
            <EdgeOrigins
              edges={links.map(link => ({
                key: link.edge.key,
                id: draw.props.synthetic?.(link.edge.id) ? undefined : link.edge.id,
                start: link.arrow.start,
                opacity: link.edge.opacity,
                stroke: link.paint.stroke,
                hot: hot.has(link.edge.key),
                receded: linkRecedes(link, draw),
              }))}
            />
          </svg>
        )}
      </div>
      {/* Under the drawing, which starts at the frame's top as every renderer's content does. */}
      {/* Opened on one item, the notice is drawn from the first paint, before the view is measured, so the band it takes
          never shrinks the stage the item was framed in. */}
      {onItem ? (
        <OpenedNotice
          shown={inView.nodes.length}
          relationships={inView.edges.length}
          total={cap.total}
          label={itemLabel(props.model, item)}
        />
      ) : (
        <Notice shown={cap.include.size} total={cap.total} noun="entities">
          {leftOut(cap)}
        </Notice>
      )}
      <GraphFooter
        caption={caption}
        strip={!selectable ? 'none' : 'focus' in props ? 'reserved' : 'needed'}
        shared={selectable ? shared : []}
        nodeById={nodeById}
        sharedOpen={sharedOpen}
        setSharedOpen={setSharedOpen}
        onSelect={onSelect}
      />
    </div>
  )
}

/**
 * What a view opened on one item shows, in words: how many entities it draws of how many the graph presents, that they
 * are those nearest the item, and how many relationships it draws among them (only those whose two ends it draws).
 * Nothing when it draws every one.
 */
function OpenedNotice({shown, relationships, total, label}: {shown: number; relationships: number; total: number; label: string}) {
  if (total <= shown) return null
  const count = (value: number, one: string, many: string) => `${value.toLocaleString()} ${value === 1 ? one : many}`
  const among = relationships ? `, with the ${count(relationships, 'relationship', 'relationships')} among them` : ''
  return (
    <StatusNotice>
      Showing {shown.toLocaleString()} of {count(total, 'entity', 'entities')}: {label} and those nearest it{among}.
    </StatusNotice>
  )
}

/** The name of the item a view opened on: its entity's label, else its ID. */
function itemLabel(model: LaidOutGraphProps['model'], id: string | undefined): string {
  const row = model.entities.find(entity => entity.id === id)
  return (row?.after ?? row?.before)?.label ?? id ?? ''
}

/** What a capped graph kept and what it left out, in words. */
function leftOut(cap: GraphCap): string {
  const count = (value: number, one: string, many: string) => `${value.toLocaleString()} ${value === 1 ? one : many}`
  const changes = cap.changesLeftOut ? ` (${count(cap.changesLeftOut, 'change', 'changes')})` : ''
  const relationships = cap.relationshipsLeftOut ? ` and ${count(cap.relationshipsLeftOut, 'relationship', 'relationships')}` : ''
  return `Changes come first, then the most connected entities with the relationships among them; left out are ${count(cap.leftOut, 'entity', 'entities')}${changes}${relationships}.`
}
