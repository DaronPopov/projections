// Arrows between lifetime bands (`layoutBands`): out of a card's right side, down or up a lane of their own in the gap
// to the next column, and into the left side of the card they reach. An arrow that skips columns crosses them in a
// corridor in its source band's padding, clear of every card. A card's arrows leave on one trunk, every run that
// shares a gap or a corridor with another has a lane of its own, and a card's arrivals spread over its left side in
// the order they come from.
//
// Arrows are routed in two states: every unit at its Before slot, and every unit at its After slot. Only cards whose
// lifetime changed have two slots, and lanes are shared between the states wherever a run is the same, so an arrow
// differs between them only where a moving card takes it, and a frame draws it between the two (`bandRoute`).
import type {Point} from '@githubnext/projections-renderer-kit'
import {diMetrics} from './geometry.js'
import {bandMetrics, bandOrder, type Band, type BandBox} from './lifetime-bands.js'
import type {Lifetime} from './model.js'

/** A link between two slots, by their keys (`slotKey`), and how it is drawn: links drawn alike may share runs. */
export interface BandLink {
  key: string
  from: string
  to: string
  /** Its change and whether it is captive, in either revision: links drawn differently never run along each other. */
  style: string
}

/** A slot the router reads: its box, its column and its band. */
export interface BandSlot {
  box: BandBox
  column: number
  band: Lifetime
}

type Edge = 'above' | 'below'

/** One link's course in one state: to the next column, across columns in a corridor, or (a cycle's) neither. */
export type BandPlan =
  | {kind: 'adjacent'; link: BandLink; state: number; from: BandSlot; to: BandSlot}
  | {kind: 'skip'; link: BandLink; state: number; from: BandSlot; to: BandSlot; depart: number; arrive: number; band: Band; edge: Edge}
  | {kind: 'other'; link: BandLink; state: number; from: BandSlot; to: BandSlot}

/** A link's route in one state, as its runs: what `bandRoute` draws, and moves between states. */
export type BandGeometry =
  | {kind: 'adjacent'; start: Point; lane: number; endY: number; tipX: number}
  | {kind: 'skip'; start: Point; out: number; corridor: number; into: number; endY: number; tipX: number}

/** Where on a card arrows attach: at the middle of its body, above a comparison's status footer. */
export const bandPortY = (box: BandBox) => box.y + Math.min(box.height, diMetrics.body) / 2

const rank = (band: Lifetime) => bandOrder.indexOf(band)

/**
 * Each link's course in each state. An arrow that skips columns runs below its source band's cards when it goes down
 * to a shorter-lived band, above them when it climbs, and within its band by the nearer edge; a card that moves
 * between bands (`toward`, by slot) crosses on the side facing the band it moves to, so its corridor run moves only
 * through the space between the bands.
 */
export function planBandLinks(
  states: readonly (readonly BandLink[])[],
  slots: ReadonlyMap<string, BandSlot>,
  bands: readonly Band[],
  toward: ReadonlyMap<string, Edge> = new Map(),
): BandPlan[] {
  return states.flatMap((links, state) =>
    links.flatMap((link): BandPlan[] => {
      const from = slots.get(link.from),
        to = slots.get(link.to)
      const band = bands.find(item => item.lifetime === from?.band)
      if (!from || !to || !band) return []
      if (to.column === from.column + 1) return [{kind: 'adjacent', link, state, from, to}]
      if (to.column <= from.column) return [{kind: 'other', link, state, from, to}]
      const edge = toward.get(link.from) ?? skipEdge(from, to, band)
      return [{kind: 'skip', link, state, from, to, depart: from.column, arrive: to.column - 1, band, edge}]
    }),
  )
}

/**
 * The edge of its band an arrow that skips columns runs along: below its cards down to a shorter-lived band, above them
 * up to a longer-lived one, and within its band by the edge nearer its two cards.
 */
function skipEdge(from: BandSlot, to: BandSlot, band: Band): Edge {
  if (rank(to.band) !== rank(from.band)) return rank(to.band) > rank(from.band) ? 'below' : 'above'
  return (bandPortY(from.box) + bandPortY(to.box)) / 2 > (band.contentTop + band.contentBottom) / 2 ? 'below' : 'above'
}

/** Greedy interval colouring: each run its lane, the lowest free one, and how many lanes there are. */
export function colour<T>(runs: readonly T[], range: (run: T) => readonly [number, number], separation: number) {
  const ends: number[] = []
  const lane = new Map<T, number>()
  for (const run of runs.toSorted((a, b) => range(a)[0] - range(b)[0] || range(a)[1] - range(b)[1])) {
    const [low, high] = range(run)
    let index = ends.findIndex(end => end + separation <= low)
    if (index < 0) index = ends.push(high) - 1
    else ends[index] = high
    lane.set(run, index)
  }
  return {lane, count: ends.length}
}

/** A corridor run: all of one slot's skipping arrows along one edge of its band, from its first column gap to its last. */
const corridorRun = (plan: Extract<BandPlan, {kind: 'skip'}>) => `${plan.link.from}|${plan.edge}|${plan.link.style}`

/**
 * The lanes each band's corridors need: one per corridor run, shared where their spans of columns don't meet. Read
 * from the columns and bands alone, so it holds however tall the paddings and wide the gaps grow.
 */
export function bandCorridors(plans: readonly BandPlan[]): {
  counts: Map<Lifetime, {above: number; below: number}>
  lane: Map<string, number>
} {
  const runs = new Map<string, {band: Lifetime; edge: Edge; low: number; high: number}>()
  for (const plan of plans) {
    if (plan.kind !== 'skip') continue
    const id = corridorRun(plan)
    const run = runs.get(id)
    runs.set(id, {
      band: plan.band.lifetime,
      edge: plan.edge,
      low: Math.min(run?.low ?? Number.POSITIVE_INFINITY, plan.depart),
      high: Math.max(run?.high ?? Number.NEGATIVE_INFINITY, plan.arrive),
    })
  }
  const counts = new Map<Lifetime, {above: number; below: number}>()
  const lane = new Map<string, number>()
  for (const band of bandOrder) {
    const count = {above: 0, below: 0}
    for (const edge of ['above', 'below'] as const) {
      const ids = [...runs].filter(([, run]) => run.band === band && run.edge === edge)
      const assigned = colour(ids, ([, run]) => [run.low, run.high], 1)
      count[edge] = assigned.count
      for (const [[id], index] of assigned.lane) lane.set(id, index)
    }
    counts.set(band, count)
  }
  return {counts, lane}
}

/** A corridor lane's height: inside its band's padding, its first lane nearest the cards. */
export function corridorY(band: Pick<Band, 'contentTop' | 'contentBottom'>, edge: Edge, lane: number): number {
  const offset = bandMetrics.padding / 2 + ((2 * lane + 1) / 2) * bandMetrics.laneSpacing
  return edge === 'below' ? band.contentBottom + offset : band.contentTop - offset
}

/** A trunk: a slot's arrows of one style, leaving it together from one port. */
export const trunk = (link: BandLink) => `${link.from}|${link.style}`

/** The height a plan's arrow comes from as it turns toward its target: its trunk's port, or its corridor lane's. */
export function approach(plan: BandPlan, corridorLane: ReadonlyMap<string, number>, departs: ReadonlyMap<string, number>) {
  if (plan.kind !== 'skip') return departs.get(trunk(plan.link)) ?? bandPortY(plan.from.box)
  return corridorY(plan.band, plan.edge, corridorLane.get(corridorRun(plan)) ?? 0)
}

/** An arrival: a target's arrows of one style, which arrive together at one port, as they are drawn alike. */
export const arrival = (link: BandLink) => `${link.to}|${link.style}`
