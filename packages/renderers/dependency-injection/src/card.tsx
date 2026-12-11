import {useMemo, type CSSProperties, type KeyboardEvent} from 'react'
import {identifier} from '@githubnext/projections-renderer-sdk/presentation'
import {
  type BoxEdge,
  cardBorderOutset,
  changeMark,
  classifyChange,
  corridorLanes,
  describeChange,
  edgeMarkerId,
  edgePaint,
  graphEdgeWeight,
  isDrawn,
  type Point,
  raisedEdges,
  type RendererLegend,
  routeBoxEdge,
  routeMark,
  routeRadius,
  routeTracks,
  surfaceMark,
} from '@githubnext/projections-renderer-kit'
import {
  EdgeArrowMarker,
  StatusNotice,
  type EdgeOrigin,
  useStageCover,
  useStageInsetBottom,
  useStageInsetTop,
  useSelectControl,
} from '@githubnext/projections-renderer-kit/react'
import {lifetimeNames, linkKind, type DiLinkKind} from './facets.js'
import type {DiUnit, Lifetime} from './model.js'
import type {DiLinkFrame} from './transition.js'
import {advance, rightX, textGap, textX} from './geometry.js'
import {lifetimeBlocks, lifetimeMark, type LifetimePattern} from './lifetime-mark.js'
import {arrivalPorts, departurePorts} from './ports.js'
import {diPadding, blockKeyDecimals, trackTolerance} from './constants.js'
export {diPadding} from './constants.js'

export {
  advance,
  halfHeight,
  halfWidth,
  headerHeight,
  kindBaseline,
  labelBaseline,
  registrationWidth,
  rightX,
  textGap,
  textX,
} from './geometry.js'

/*
 * What the transition's cards and diff mode's cards share: card geometry,
 * text fitting, descriptions, link routing and drawing, and the legend.
 */

/**
 * The space around a fitted composition, CSS px: `diPadding`, and above it the host's `stage-inset-top` where it sends
 * one (`styles.css` pads the canvas the same), so the composition opens below what the host overlays on the frame;
 * `useCoveredPadding` then moves it down only where the fitted composition would reach the host's `stage-cover`.
 */
export function useDiPadding(): {x: number; y: number; top: number} {
  const insetTop = useStageInsetTop()
  const insetBottom = useStageInsetBottom()
  // A host that says exactly what it overlays leaves both ends to the kit's `useCoveredPadding`; one that gives only
  // bands keeps clear of them.
  const covered = Boolean(useStageCover())
  const top = covered ? diPadding : (insetTop ?? diPadding)
  const y = covered ? diPadding : Math.max(diPadding, insetBottom ?? 0)
  return useMemo(() => ({x: diPadding, y, top}), [y, top])
}

/**
 * What the view says when it draws no cards: that this end of the transition has none, or, when neither end has any,
 * that nothing is registered at all.
 */
export function emptyMessage(composed: boolean, comparing: boolean): {title: string; text: string} {
  if (composed) return {title: 'No registrations at this point', text: 'Move the transition to see the container.'}
  if (comparing) return {title: 'No registrations', text: 'Neither revision registers a service.'}
  return {title: 'No registrations', text: 'This composition registers no services.'}
}

/**
 * Says a composition draws only some of its units (`diCap`): how many of how many, and that changes come first, or how
 * many of them are left out when they alone are more than the limit.
 */
export function CapNotice({drawn, total, changesLeftOut}: {drawn: number; total: number; changesLeftOut: number}) {
  if (drawn >= total) return null
  const changes = changesLeftOut
    ? `${changesLeftOut.toLocaleString('en-US')} changed ${changesLeftOut === 1 ? 'registration' : 'registrations'} left out`
    : 'changes first'
  return (
    <StatusNotice>
      Showing {drawn.toLocaleString('en-US')} of {total.toLocaleString('en-US')} registrations, {changes}. Use the host's table for the
      complete model.
    </StatusNotice>
  )
}

const lifetimeMeanings: Record<Lifetime, string> = {
  singleton: 'one instance for the lifetime of the application',
  scoped: 'one instance per scope',
  transient: 'a new instance every time it is injected',
  unknown: 'no container registration resolves this type',
}

/** The lifetime as a human label (`Singleton`), or the container's own scope name exactly as the data has it (`request`). */
export function lifetimeLabelOf(unit: DiUnit, lifetime: Lifetime): string {
  return unit.scope ?? lifetimeNames[lifetime]
}

export function lifetimeDescription(unit: DiUnit): string {
  const scope = unit.scope ? ` (${unit.scope})` : ''
  const declared = unit.declaredLifetime
    ? `, declared ${lifetimeNames[unit.declaredLifetime]} but re-created with the scoped services it injects`
    : ''
  return `${lifetimeNames[unit.lifetime]}${scope}: ${lifetimeMeanings[unit.lifetime]}${declared}`
}

/** The transition's cards fit text to its place; diff mode's cards show it whole (`diCardText`). */
export function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value
}

/** Characters of `style` text that fit between the text column and a right-aligned `beside` text. */
export function room(style: keyof typeof advance, beside = '', besideStyle: keyof typeof advance = 'key'): number {
  const reserved = beside ? beside.length * advance[besideStyle] + textGap : 0
  return Math.floor((rightX - textX - reserved) / advance[style])
}

/** What a unit registers, in words: an alias, a contract and what resolves it, or a type registered as itself. */
function contractPhrase(unit: DiUnit): string {
  if (unit.aliasOf) return `${unit.contract}, an alias of ${unit.aliasOf}`
  if (unit.contract) return `${unit.contract} resolved by ${unit.implementation}`
  return `${unit.implementation}, registered as its own type`
}

export function unitDescription(unit: DiUnit): string {
  const contract = contractPhrase(unit)
  const keyed = unit.key ? `, keyed ${unit.key}` : ''
  const note = unit.note ? `, ${unit.note}` : ''
  return `${contract}${keyed}${note}, ${lifetimeLabelOf(unit, unit.lifetime)}`
}

export function activate(event: KeyboardEvent, action: () => void) {
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  event.stopPropagation()
  action()
}

export interface CardBox {
  x: number
  y: number
  width: number
  height: number
}

/**
 * A link's route: `crossing` names the cards it crosses when no route around them exists, so it is drawn the way that
 * overlaps them least and marked (`data-projections-route="crossing"`) for the renderer checks to report.
 */
export type LinkRoute = BoxEdge & {crossing?: string[]}

/** A box drawn round some cards (a module's frame): arrows keep out of it unless they start or end at one of them. */
export interface Enclosure {
  /** Named in a route's `crossing` when it can't keep out. */
  id: string
  box: CardBox
  members: ReadonlySet<string>
}

/**
 * Routes every link around every card but its own two, and around every enclosure (a module's frame) but those of its
 * own two cards. A card with one outgoing (or incoming) link below it keeps that link at its centred port. When no
 * route clears them, the link takes the route that overlaps them least, with the cards and enclosures it crosses in
 * `crossing`.
 */
export function routeLinks(
  cards: ReadonlyMap<string, CardBox>,
  links: readonly DiLinkFrame[],
  /** How far each head's tip stays outside its target card (see the kit's `cardBorderOutset`). */
  outset = cardBorderOutset(),
  enclosures: readonly Enclosure[] = [],
  /** On a card under its frame's label, where arrows into it may arrive from (see `frameHeadings`). */
  arrivalsFrom: ReadonlyMap<string, number> = new Map(),
): Map<string, LinkRoute> {
  // A card's arrows down to cards below leave from the middle of its bottom, as one trunk, or, drawn differently, from
  // ports of their own (`departurePorts`), and arrive spread evenly over a band centred on the top of the card they
  // reach, in the order they come from (`arrivalPorts`). The layout's estimates of their room place them alike.
  const downward = (link: DiLinkFrame) => (cards.get(link.toId)?.y ?? 0) > (cards.get(link.fromId)?.y ?? 0)
  const down = links.filter(downward)
  const widthOf = (id: string) => cards.get(id)?.width ?? 0
  const departure = departurePorts(down, widthOf)
  const laidOut = (departs: ReadonlyMap<string, number>) => {
    const startOf = (link: DiLinkFrame): Point => ({x: departs.get(link.key) ?? link.from.x, y: link.from.y})
    const arrival = arrivalPorts(down, widthOf, link => departs.get(link.key) ?? link.from.x, arrivalsFrom)
    const portsOf = (link: DiLinkFrame) =>
      downward(link)
        ? {start: startOf(link), end: {x: arrival.get(link.key) ?? link.to.x, y: link.to.y - outset}}
        : ({} as {start?: Point; end?: Point})
    const route = (link: DiLinkFrame, tracks: readonly number[] = [], lane = 0) => {
      const from = cards.get(link.fromId)!,
        to = cards.get(link.toId)!
      const ports = portsOf(link)
      if (ports.end) ports.end = {x: ports.end.x, y: link.to.y}
      const foreign = enclosures.filter(({members}) => !members.has(link.fromId) && !members.has(link.toId))
      const others = [
        ...[...cards].filter(([id]) => id !== link.fromId && id !== link.toId),
        ...foreign.map(({id, box}) => [id, box] as const),
      ]
      const routed = routeBoxEdge(
        from,
        to,
        others.map(([, box]) => box),
        'curved',
        ports,
        outset,
        tracks,
        lane,
      )
      return 'blocked' in routed ? {...routed.least, crossing: routed.crossed.map(index => others[index]![0])} : routed
    }
    // Every run down a corridor, on lanes of their own where they share one (see the kit's `corridorLanes`); then every S
    // the arrows turn on, then again with the runs that share a gap on separate tracks (see the kit's `routeTracks`).
    const plain = links.map(link => ({link, routed: route(link)}))
    const lanes = new Map(corridorLanes(plain.map(({routed}) => routed.corridor)).map((lane, index) => [plain[index]?.link.key, lane]))
    const first = plain.map(({link, routed}) => ({
      link,
      turns: ((lanes.get(link.key) ?? 0) === 0 ? routed : route(link, [], lanes.get(link.key))).turns ?? [],
    }))
    const turns = first.flatMap(({link, turns: linkTurns}) => linkTurns.map((turn, index) => ({...turn, key: link.key, index})))
    const tracks = new Map<string, number[]>()
    routeTracks(turns).forEach((track, index) => {
      const turn = turns[index]!
      tracks.set(turn.key, [...(tracks.get(turn.key) ?? [])])
      tracks.get(turn.key)![turn.index] = track
    })
    return {route, turns, tracks, lanes}
  }
  // A card whose arrows its row's gap can't hold on tracks of their own (a run held short of its track) keeps one trunk.
  const fromOf = new Map(links.map(link => [link.key, link.fromId]))
  const first = laidOut(departure)
  let {route, tracks, lanes} = first
  const {turns} = first
  const cramped = new Set(
    turns.flatMap(turn => {
      const track = tracks.get(turn.key)?.[turn.index] ?? 0
      const slack = (turn.band[1] - turn.band[0]) / 2 - routeRadius
      return departure.has(turn.key) && Math.abs(track) > slack + trackTolerance ? [fromOf.get(turn.key)] : []
    }),
  )
  if (cramped.size) ({route, tracks, lanes} = laidOut(new Map([...departure].filter(([key]) => !cramped.has(fromOf.get(key))))))
  return new Map(links.map(link => [link.key, route(link, tracks.get(link.key) ?? [], lanes.get(link.key) ?? 0)] as const))
}

/** Each link's origin dot, for the kit's `EdgeOrigins`: where its route starts, in its line's color as drawn now. */
export function linkOrigins(
  links: readonly DiLinkFrame[],
  routes: ReadonlyMap<string, {start: Point}>,
  emphasisOf: (link: DiLinkFrame) => number,
): EdgeOrigin[] {
  return links.flatMap(link => {
    const route = routes.get(link.key)
    return route
      ? [
          {
            key: link.key,
            id: link.id,
            start: route.start,
            opacity: link.opacity,
            stroke: edgePaint(link, emphasisOf(link), graphEdgeWeight).stroke,
          },
        ]
      : []
  })
}

/** A link's line, in its paint, with its arrowhead (the marker its `LinkView` defines, `arrowId`). */
function LinkLine({link, d, arrowId, emphasis, diff}: {link: DiLinkFrame; d: string; arrowId: string; emphasis: number; diff: boolean}) {
  const dashed = (diff || isDrawn(emphasis)) && link.status === 'removed'
  return (
    <g style={edgePaint(link, emphasis, graphEdgeWeight)}>
      <path
        d={d}
        data-projections-edge="line"
        className={`graph-edge ${link.collection ? 'collection' : ''} ${link.optional ? 'optional' : ''} ${link.resolution ? 'resolution' : ''} ${link.alias ? 'alias' : ''} ${isDrawn(emphasis) ? `graph-edge-emphasis ${classifyChange(link)}` : ''}`}
        style={{stroke: 'inherit', strokeWidth: 'inherit'}}
        markerEnd={`url(#${arrowId})`}
        strokeDasharray={dashed ? '5 3' : undefined}
      />
    </g>
  )
}

/**
 * A link's line drawn again over the others (the kit's `raisedEdges`: a ringed card's links, then the ringed one), so
 * it is traced whole: artwork only, ringing with its link (`data-projections-ring-with`). The links themselves, and
 * their hit paths, keep their order, so keyboard focus moves through them in a stable order.
 */
export function RaisedLinkView({
  link,
  route,
  markerId,
  emphasis,
  diff = false,
}: {
  link: DiLinkFrame
  route: LinkRoute
  markerId: string
  emphasis: number
  diff?: boolean
}) {
  return (
    <g
      className="graph-link-raised"
      opacity={link.opacity}
      data-edge-key={link.key}
      data-projections-ring-with={link.id}
      {...surfaceMark('route')}
    >
      <LinkLine link={link} d={route.d} arrowId={edgeMarkerId(markerId, link.key)} emphasis={emphasis} diff={diff} />
    </g>
  )
}

/** The layer of raised links (`RaisedLinkView`), over the links, for those `ringed` IDs raise (the kit's `raisedEdges`). */
export function RaisedLinks({
  links,
  routes,
  markerId,
  ringed,
  emphasisOf,
  diff = false,
}: {
  links: readonly DiLinkFrame[]
  routes: ReadonlyMap<string, LinkRoute>
  markerId: string
  ringed: readonly (string | null)[]
  emphasisOf: (link: DiLinkFrame) => number
  diff?: boolean
}) {
  return (
    <g className="graph-links-raised" aria-hidden="true">
      {raisedEdges(links, link => link, ringed).flatMap(link => {
        const route = routes.get(link.key)
        return route
          ? [<RaisedLinkView key={link.key} link={link} route={route} markerId={markerId} emphasis={emphasisOf(link)} diff={diff} />]
          : []
      })}
    </g>
  )
}

/** How a link's control names its kind. */
const linkKindNames: Record<DiLinkKind, string> = {
  alias: 'alias',
  'runtime resolution': 'runtime resolution',
  dependency: 'constructor dependency',
}

/** Which half of a rewired link this is, in the diff, where its old and new endpoints are drawn apart. */
function endpointsNote(key: string): string {
  if (key.endsWith(':before')) return ', old endpoints'
  if (key.endsWith(':after')) return ', new endpoints'
  return ''
}

/** A link's tooltip: what kind of link it is, with a constructor dependency's parameter. */
function linkTitle(link: Pick<DiLinkFrame, 'alias' | 'resolution' | 'parameter'>): string {
  const kind = linkKind(link)
  if (kind === 'alias') return 'alias: the same instance under another token'
  if (kind === 'runtime resolution') return 'runtime service resolution'
  return `${link.parameter ? `${link.parameter}: ` : ''}constructor dependency`
}

/** The label along a link: an alias's or a runtime resolution's words, else its parameter (`[]` for a collection). */
function linkLabel(link: Pick<DiLinkFrame, 'alias' | 'resolution' | 'parameter' | 'collection'>): string {
  const kind = linkKind(link)
  if (kind === 'alias') return 'alias of'
  if (kind === 'runtime resolution') return 'resolved at runtime'
  return `${link.parameter}${link.collection ? '[]' : ''}`
}
/**
 * One link, in the kit's edge style: a focusable hit path and the arrow (its
 * origin dot is the kit's `EdgeOrigins`), and its parameter while either card is selected. In diff mode it carries
 * its change (`data-change`), a removed link stays dashed and a rewired
 * link's two parts say which endpoints they show.
 */
export function LinkView({
  link,
  route,
  markerId,
  emphasis,
  labelled,
  selectedId,
  onSelect,
  diff = false,
}: {
  link: DiLinkFrame
  route: LinkRoute
  markerId: string
  emphasis: number
  labelled: boolean
  selectedId: string | null
  onSelect: (id: string) => void
  diff?: boolean
}) {
  const selectControl = useSelectControl()
  const {d, start, end} = route
  const paint = edgePaint(link, emphasis, graphEdgeWeight)
  const arrowId = edgeMarkerId(markerId, link.key)
  const kind = linkKindNames[linkKind(link)]
  const part = diff ? endpointsNote(link.key) : ''
  // A link's annotation badge sits at its target end, clear of the source card's status footer.
  return (
    <g
      className="graph-link"
      opacity={link.opacity}
      data-entity-id={link.id}
      data-from-id={link.fromId}
      data-to-id={link.toId}
      data-edge-key={link.key}
      {...routeMark(route.crossing ?? [])}
      data-projections-annotation-anchor="bottom-right"
      {...(diff ? {...changeMark(link), style: {'--emphasis': emphasis} as CSSProperties} : {})}
    >
      <defs>
        <EdgeArrowMarker id={arrowId} color={paint.stroke} />
      </defs>
      <path
        d={d}
        className="edge-hit"
        role="button"
        tabIndex={0}
        aria-label={`Inspect ${kind}${link.parameter ? ` ${link.parameter}` : ''}, ${describeChange(link)}${part}`}
        {...selectControl(selectedId === link.id)}
        onClick={() => onSelect(link.id)}
        onKeyDown={event => activate(event, () => onSelect(link.id))}
      >
        <title>{linkTitle(link)}</title>
      </path>
      <LinkLine link={link} d={d} arrowId={arrowId} emphasis={emphasis} diff={diff} />
      {labelled && (!!link.parameter || link.resolution || link.alias) && (
        <text
          x={(start.x + end.x) / 2}
          y={(start.y + end.y) / 2}
          className="di-parameter"
          textAnchor="middle"
          {...(link.resolution || link.alias ? {} : identifier)}
        >
          {linkLabel(link)}
        </text>
      )}
    </g>
  )
}

/**
 * The lifetime mark beside a card's kind and name lines, from `top` to `bottom` (card units from the card's centre):
 * its blocks as `pattern` lays them (see `lifetimePattern`), one tall block for a singleton, two for scoped, four for
 * transient, hollow when no registration resolves the implementation.
 */
export function LifetimeMark({
  lifetime,
  top,
  bottom,
  pattern,
}: {
  lifetime: Lifetime
  top: number
  bottom: number
  pattern: LifetimePattern
}) {
  const length = bottom - top
  return (
    <g className={`di-lifetime ${lifetime}`} aria-hidden="true">
      {lifetimeBlocks(pattern, length).map(({y, height}) => (
        <rect
          key={y.toFixed(blockKeyDecimals)}
          x={lifetimeMark.x - lifetimeMark.width / 2}
          y={top + y}
          width={lifetimeMark.width}
          height={height}
          rx={Math.min(lifetimeMark.radius, height / 2)}
        />
      ))}
    </g>
  )
}

/**
 * The key the host draws once beside every pane, on one line: the alias's dotted line, when the composition draws
 * one. Lifetimes need none: each card names its lifetime beside its kind line, and its mark (`LifetimeMark`) counts
 * the instances it makes. Collections and runtime resolutions draw plain lines, as dashes mean removed: their links
 * name them (label, tooltip and accessible name) and their cards' footers.
 */
export function diLegend(runtimeResolution: boolean, aliases = false): RendererLegend {
  return {
    items: [...(aliases ? [{label: 'Alias: the same instance', token: 'color-fg-muted' as const, shape: 'dotted' as const}] : [])],
  }
}
