// The graph canvas: lays out each comparison step, then draws the transition.
import {useEffect, useMemo, useState} from 'react'
import type {Entity} from '@githubnext/projections-schemas'
import type {EntityChange} from '@githubnext/projections-renderer-sdk/presentation'
import {statusParts} from '../../emphasis.js'
import {createGraphTransition} from '../../graph-transition/create.js'
import type {GraphTransition, TransitionNode} from '../../graph-transition.js'
import {cardWidthRange, entityKindLine, graphCardWidth} from '../../card-text.js'
import {hasIcon} from '../../card-icons.js'
import {usePaintGate} from '../shell/frame.js'
import {diffCardText} from '../../diff-card/text.js'
import type {DiffCardText} from '../../diff-card/metrics.js'
import type {FieldLine} from '../../diff/lines.js'
import {relationshipFieldLines} from '../../graph-canvas/relationship-fields.js'
import {graphEntityLimit, type GraphCanvasProps} from './props.js'
import {graphCap, type GraphCap} from '../../graph-canvas/cap.js'
import {LaidOutGraph} from './laid-out-graph.js'
import {sameItems} from './same-items.js'
import {expanderMetrics} from './entity-card.js'
import {badgeCardWidth, badgeGrowth} from '../../graph-canvas/badges.js'
import {fanInWidths} from '../../graph-canvas/fan-in.js'
import {subtitleGrowth} from './subtitle.js'
import {labelGrowth, totalGrowth} from './card-growth.js'
import {useMassFolds} from './mass-folds.js'
import {compactCards} from './compact-cards.js'
import {useNeighbourGroups} from './neighbour-groups.js'
import {isMassFold} from '../../mass-fold.js'

/**
 * The room a row's card keeps at the right of its kind line for its expander, when it has one (see `EntityCard`): on
 * top of what its text needs, even at the widest text width (`cardWidthRange`).
 */
function expanderRoom(props: GraphCanvasProps, row: EntityChange<Entity>): number {
  const expands =
    ((props.synthetic?.(row.id) ?? false) || isMassFold(row.id)) &&
    props.syntheticAction?.((row.after ?? row.before)!)?.expanded !== undefined
  return expands ? expanderMetrics.size + 4 : 0
}

/** A row as the node a renderer's `describeStatus` reads: its change, wherever it is drawn. */
function statusNode(row: EntityChange<Entity>): TransitionNode {
  return {...row, x: 0, y: 0, width: 0, height: 0, group: false, opacity: 1, local: 1}
}

/**
 * The theme's extra-small type size (card text) over the default 12, read once when the canvas mounts, after the host
 * theme is applied; 1 outside a browser. Cards are sized to their text at that size (see `GraphCardText.textScale`).
 */
function useCardTextScale(): number {
  const [scale] = useState(() => {
    if (typeof document === 'undefined') return 1
    const size = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--projections-font-size-xs'))
    return size > 0 ? Math.round((size / 12) * 1000) / 1000 : 1
  })
  return scale
}

/** Inputs a transition was laid out for, to tell a current layout from a stale one. */
interface Laid {
  inputs: readonly unknown[]
  source: unknown
  transition?: GraphTransition
  error?: Error
}

/**
 * The staged graph canvas shared by the graph, DAG and architecture renderers:
 * ELK layouts per comparison step (laid out off the main thread before the
 * first paint), identity-stable cards, spline relationships that morph on the
 * same clock as their cards, stable framing across the whole transition, and
 * host-driven change emphasis. A dozen or more sibling cards removed (or added)
 * together fold into one card that counts them and opens in place
 * (`foldMassChanges`), as do the Changes scope's neighbour groups
 * (`useNeighbourGroups`).
 */
export function GraphCanvas(props: GraphCanvasProps) {
  return <Canvas {...useMassFolds(useNeighbourGroups(props))} />
}

function Canvas(props: GraphCanvasProps) {
  const {model, schedule, comparing, visibleIds} = props
  // Under the Changes scope the model is a view of the whole one, which a renderer's own `source` (its input model) is
  // in All: Changes and All are views of one document, so the drawing stays while the other is laid out, and moves to it.
  const source = props.scope?.all ?? props.source
  const orientation = props.orientation ?? 'vertical'
  const compound = props.compound ?? false
  // Past the limit, the changes and the most connected entities are laid out, with the relationships among them.
  const cap = useMemo(() => graphCap(model, graphEntityLimit, visibleIds), [model, visibleIds])
  const {include} = cap
  // Shared prerequisites join and split at one point in a pipeline's own layout (its jobs, and the trigger that starts
  // them); comparisons draw every link.
  const junctions =
    !comparing && model.schema === 'dag/v0' && model.entities.every(row => ['job', 'trigger'].includes((row.after ?? row.before)!.kind))
  // Diff mode lays out one union, with modified cards grown for their field changes.
  const diff = props.diff && comparing
  // A held pane of side by side or swipe draws one revision, so it lays out only that one.
  const held = comparing && !diff ? props.pane : undefined
  const {changedFields, changedRelationshipFields} = props
  const fields = useMemo(() => {
    if (!diff) return undefined
    const lines = new Map<string, readonly FieldLine[]>()
    for (const row of model.entities) {
      const found = row.status === 'modified' ? changedFields?.(row) : undefined
      if (found !== undefined && found.length > 0) lines.set(row.id, found)
    }
    // The modified relationships into each card follow its own changes.
    if (changedRelationshipFields !== false) {
      for (const [id, found] of relationshipFieldLines(model, changedRelationshipFields)) {
        lines.set(id, [...(lines.get(id) ?? []), ...found])
      }
    }
    return lines.size ? lines : undefined
  }, [diff, changedFields, changedRelationshipFields, model])
  // A graph's cards share the width its longest card text needs (`graphCardsWidth`), and a diff card's text is laid out
  // whole, its card growing to hold it. The card's text functions are read as they are when what the cards are laid out
  // from changes, without relaying out when a renderer passes new but equivalent ones.
  const textScale = useCardTextScale()
  // Cards with badges grow a row for each row of them, and are at least as wide as their widest badge needs.
  const {badges, icon, labelLines} = props
  // Which cards are compact, by value: a new but equivalent `compact` sizes nothing again, a changed one does.
  const compactIds = model.entities
    .filter(row => props.compact?.(row.id) ?? false)
    .map(row => row.id)
    .join('\n')
  const textInputs = [diff, model, fields, textScale, badges, icon, comparing, orientation, labelLines, compactIds]
  const [text, setText] = useState({inputs: textInputs, props})
  if (!sameItems(text.inputs, textInputs)) setText({inputs: textInputs, props})
  const badgeWidth = useMemo(() => badgeCardWidth(model.entities, badges, textScale), [model, badges, textScale])
  // Compact cards keep their own one-line size in every layout, and leave the other cards' shared width alone.
  const compact = useMemo(() => compactCards(model, text.props, textScale), [model, text, textScale])
  const sized = useMemo(() => model.entities.filter(row => !compact.has(row.id)), [model, compact])
  const cards = useMemo(() => {
    if (!diff) return undefined
    const {kindLine, detail, prose, describeStatus} = text.props
    const card = (row: EntityChange<Entity>, width?: number) => {
      const entity = (row.after ?? row.before)!
      return diffCardText({
        before: row.before,
        after: row.after,
        kind: kindLine?.(entity) ?? entityKindLine(entity.kind),
        icon: hasIcon(row, icon),
        detail,
        prose: prose?.(entity) ?? false,
        labelLines: text.props.labelLines,
        fields: fields?.get(row.id),
        status: describeStatus?.(statusNode(row)) ?? statusParts(row),
        textScale,
        width,
        reserve: expanderRoom(text.props, row),
      })
    }
    // The graph's cards share the width the widest needs, and their text wraps to it.
    const width = Math.max(cardWidthRange.min, badgeWidth, ...sized.map(row => card(row).width))
    return new Map(sized.map(row => [row.id, card(row, width)]))
  }, [diff, sized, fields, textScale, badgeWidth, icon, text])
  // Hubs grow so the relationships into them keep apart (see `fanInWidths`); otherwise the cards keep one width and
  // line up in columns.
  const {subtitle} = props
  const widths = useMemo(() => {
    const own = [...compact].map(([id, card]) => [id, card.width] as const)
    if (cards) return new Map([...fanInWidths(model, new Map([...cards].map(([id, card]) => [id, card.width])), orientation), ...own])
    const {kindLine, detail, prose, describeStatus} = text.props
    const status = describeStatus && ((row: EntityChange<Entity>) => describeStatus(statusNode(row)))
    const rowText = {kindLine, detail, prose, icon, status, comparing, textScale, labelLines}
    const width = Math.max(
      badgeWidth,
      cardWidthRange.min,
      ...sized.map(row => graphCardWidth(row, rowText) + expanderRoom(text.props, row)),
    )
    return new Map([...fanInWidths(model, new Map(sized.map(row => [row.id, width] as const)), orientation), ...own])
  }, [cards, compact, model, sized, comparing, textScale, badgeWidth, orientation, icon, labelLines, text])
  // Cards grow for their badge rows, their label's wrapped lines and their subtitle's lines.
  const badgeRows = useMemo(
    () => (badges ? badgeGrowth(model.entities, badges, widths, textScale) : undefined),
    [badges, model, widths, textScale],
  )
  const subtitleRows = useMemo(
    () => (subtitle ? subtitleGrowth(model.entities, subtitle, widths, textScale) : undefined),
    [subtitle, model, widths, textScale],
  )
  // Diff cards lay out their text whole, wrapped labels and all.
  const labelRows = useMemo(
    () => (cards ? undefined : labelGrowth(model.entities, text.props, widths, textScale, row => expanderRoom(text.props, row))),
    [cards, model, text, widths, textScale],
  )
  const grow = useMemo(() => totalGrowth(badgeRows, labelRows, subtitleRows), [badgeRows, labelRows, subtitleRows])
  // Routes drawn in different colors (`relationshipColor`) never share a port or a trunk.
  const {relationshipColor} = props
  const inputs = useMemo(
    () => [model, schedule, orientation, compound, include, junctions, diff, cards, compact, widths, grow, held, relationshipColor],
    [model, schedule, orientation, compound, include, junctions, diff, cards, compact, widths, grow, held, relationshipColor],
  )
  const [laid, setLaid] = useState<Laid>()
  useEffect(() => {
    let current = true
    const heights = new Map([...(cards ?? [])].map(([id, card]) => [id, card.height + (grow?.get(id) ?? 0)]))
    createGraphTransition(model, schedule, {
      orientation,
      compound,
      include,
      junctions,
      widths,
      footer: comparing,
      ...(grow ? {grow} : {}),
      ...(compact.size ? {heights: new Map([...compact].map(([id, card]) => [id, card.height]))} : {}),
      ...(held ? {held} : {}),
      ...(diff ? {diffOnly: {heights}} : {}),
      ...(relationshipColor ? {drawn: relationshipColor} : {}),
    }).then(
      transition => {
        if (current) setLaid({inputs, source, transition})
      },
      (error: unknown) => {
        if (current) setLaid({inputs, source, error: error instanceof Error ? error : new Error(String(error))})
      },
    )
    return () => {
      current = false
    }
  }, [
    inputs,
    source,
    model,
    schedule,
    orientation,
    compound,
    include,
    junctions,
    diff,
    cards,
    compact,
    widths,
    grow,
    comparing,
    held,
    relationshipColor,
  ])
  const ready = laid?.inputs === inputs
  usePaintGate(ready)
  if (ready && laid.error) throw laid.error
  // While a new step order, or a new view of the same document, is laid out, the current layout stays rather than
  // flashing empty, so cards keep their focus.
  const same = laid && (laid.inputs[0] === model || (source !== undefined && laid.source === source))
  const transition = same ? laid.transition : undefined
  // While another document is laid out, the graph drawn last stays as it was (its rendered acknowledgement waits for
  // the new one), so presenting another document is one change, not empty and then drawn. Another document is drawn
  // afresh (framed and zoomed as it opens); a new layout or view of the same one keeps the view.
  const document = source ?? model
  const [last, setLast] = useState<Drawn>()
  // A layout the props have moved past is drawn only in place of a view of the same document already shown. As the
  // first view it would open on what the host no longer shows (every item, while the scope it sent with its documents
  // is laid out), then jump to the layout it asked for.
  const next: Drawn | undefined =
    transition && (ready || last?.document === document)
      ? {
          key: last?.document === document ? last.key : (last?.key ?? 0) + 1,
          document,
          props,
          transition,
          orientation,
          cap,
          fields,
          cards,
          textScale,
          badgeGrowth: badgeRows,
          subtitleGrowth: subtitleRows,
          stale: !ready,
        }
      : last
  const shown = next && last && sameDrawn(next, last) ? last : next
  if (shown !== last) setLast(shown)
  return shown ? (
    <LaidOutGraph
      key={shown.key}
      {...shown.props}
      transition={shown.transition}
      orientation={shown.orientation}
      cap={shown.cap}
      fields={shown.fields}
      cards={shown.cards}
      textScale={shown.textScale}
      badgeGrowth={shown.badgeGrowth}
      subtitleGrowth={shown.subtitleGrowth}
      stale={shown.stale}
    />
  ) : (
    <div className="graph-container">
      <div className="graph-loading" role="status" aria-busy="true">
        <span>Laying out the graph…</span>
      </div>
    </div>
  )
}

/** The graph drawn last: its document and the props and layout it was drawn with. */
interface Drawn {
  key: number
  /** The document drawn (its `source`, else its model). */
  document: unknown
  props: GraphCanvasProps
  transition: GraphTransition
  orientation: 'vertical' | 'horizontal'
  cap: GraphCap
  fields: ReadonlyMap<string, readonly FieldLine[]> | undefined
  cards: ReadonlyMap<string, DiffCardText> | undefined
  textScale: number
  badgeGrowth: ReadonlyMap<string, number> | undefined
  subtitleGrowth: ReadonlyMap<string, number> | undefined
  /** Whether `transition` was laid out for earlier props than `props` (see `LaidOutGraphProps.stale`). */
  stale: boolean
}

/** Every field of a drawing. */
const drawnFields = [
  'key',
  'document',
  'props',
  'transition',
  'orientation',
  'cap',
  'fields',
  'cards',
  'textScale',
  'badgeGrowth',
  'subtitleGrowth',
  'stale',
] as const satisfies readonly (keyof Drawn)[]

/** Whether two drawings are the same: every field the same value. */
function sameDrawn(a: Drawn, b: Drawn): boolean {
  return drawnFields.every(field => a[field] === b[field])
}
