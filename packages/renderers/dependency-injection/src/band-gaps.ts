// The column gaps of the lifetime bands (`band-routes.ts` plans the arrows): where a card's arrows leave and arrive,
// the lanes each gap needs for them, and every arrow's runs in each state (`BandGeometry`).
import {cardBorderOutset, compareIds} from '@githubnext/projections-renderer-kit'
import {approach, arrival, bandPortY, colour, trunk, type BandGeometry, type BandPlan} from './band-routes.js'
import {diMetrics} from './geometry.js'
import {bandMetrics, type BandBox, type BandLayout} from './lifetime-bands.js'

/**
 * Where each trunk leaves its card's right side: one port for each style of arrow the card draws, either state, spread
 * over its body in the order of their styles, so arrows drawn differently never leave along each other.
 */
function departures(plans: readonly BandPlan[]): Map<string, number> {
  const bySource = new Map<string, {box: BandBox; styles: Set<string>}>()
  for (const plan of plans) {
    if (plan.kind === 'other') continue
    const source = bySource.get(plan.link.from) ?? {box: plan.from.box, styles: new Set<string>()}
    source.styles.add(plan.link.style)
    bySource.set(plan.link.from, source)
  }
  const ports = new Map<string, number>()
  for (const [source, {box, styles}] of bySource) {
    for (const [index, style] of [...styles].toSorted(compareIds).entries()) {
      ports.set(`${source}|${style}`, spread(box, index, styles.size))
    }
  }
  return ports
}

/**
 * The `index`th of `count` ports spread over a card's body, about its middle: `shift` lower, which keeps arrivals half
 * a step off departures, so a card's arrival never lines up with the departure of a card level with it in the column
 * before, whose stubs would otherwise run along each other across the gap between them.
 */
function spread(box: BandBox, index: number, count: number, shift = 0): number {
  const body = Math.min(box.height, diMetrics.body)
  const step = count > 1 ? Math.min(bandMetrics.arrivalStep, (body - bandMetrics.arrivalInset) / (count - 1)) : 0
  return bandPortY(box) + shift + (index - (count - 1) / 2) * step
}

/**
 * Where each style of arrow arrives on its target's left side: one port per style either state draws, spread over its
 * body in the order the arrows come from, top first, so no port moves between the states and arrows drawn differently
 * never arrive along each other, however many arrive (a hub's dozens).
 */
function arrivals(
  plans: readonly BandPlan[],
  corridorLane: ReadonlyMap<string, number>,
  departs: ReadonlyMap<string, number>,
): Map<string, number> {
  const byTarget = new Map<string, {box: BandBox; into: Map<string, number>}>()
  for (const plan of plans) {
    if (plan.kind === 'other') continue
    const target = byTarget.get(plan.link.to) ?? {box: plan.to.box, into: new Map<string, number>()}
    const from = approach(plan, corridorLane, departs)
    target.into.set(plan.link.style, Math.min(target.into.get(plan.link.style) ?? from, from))
    byTarget.set(plan.link.to, target)
  }
  const ports = new Map<string, number>()
  for (const [target, {box, into}] of byTarget) {
    const list = [...into].toSorted(([a, from], [b, other]) => from - other || compareIds(a, b))
    for (const [index, [style]] of list.entries()) {
      ports.set(`${target}|${style}`, spread(box, index, list.length, bandMetrics.arrivalStep / 2))
    }
  }
  return ports
}

/** A gap's run: its gap, and the heights it spans. */
interface GapRun {
  gap: number
  low: number
  high: number
}

/**
 * The lanes each column gap needs: a trunk for each slot whose arrows leave into it, over every height they reach,
 * and a run for each arrow arriving from a corridor, shared where their spans top to bottom don't meet. Read from
 * heights alone, so it holds when the gaps widen.
 */
export function bandGapLanes(
  plans: readonly BandPlan[],
  corridorLane: ReadonlyMap<string, number>,
): {counts: number[]; lane: Map<string, number>; ports: Map<string, number>; departs: Map<string, number>} {
  const departs = departures(plans)
  const ports = arrivals(plans, corridorLane, departs)
  const runs = new Map<string, GapRun>()
  const extend = (id: string, gap: number, a: number, b: number) => {
    const run = runs.get(id)
    runs.set(id, {gap, low: Math.min(run?.low ?? a, a, b), high: Math.max(run?.high ?? a, a, b)})
  }
  for (const plan of plans) {
    if (plan.kind === 'other') continue
    const {from} = plan
    const end = ports.get(arrival(plan.link)) ?? bandPortY(plan.to.box)
    const port = departs.get(trunk(plan.link)) ?? bandPortY(from.box)
    if (plan.kind === 'adjacent') extend(`from:${trunk(plan.link)}`, from.column, port, end)
    else {
      const y = approach(plan, corridorLane, departs)
      extend(`from:${trunk(plan.link)}`, from.column, port, y)
      extend(`to:${arrival(plan.link)}`, plan.arrive, y, end)
    }
  }
  const counts: number[] = []
  const lane = new Map<string, number>()
  const byGap = new Map<number, [string, GapRun][]>()
  for (const entry of runs) byGap.set(entry[1].gap, [...(byGap.get(entry[1].gap) ?? []), entry])
  for (const [gap, list] of byGap) {
    const assigned = colour(list, ([, run]) => [run.low, run.high], bandMetrics.stackGap / 2)
    counts[gap] = assigned.count
    for (const [[id], index] of assigned.lane) lane.set(id, index)
  }
  return {counts, lane, ports, departs}
}

/** Where a lane runs down a gap: its lanes centred in it, `laneSpacing` apart. */
export function laneX(gaps: BandLayout['gaps'], counts: readonly number[], gap: number, lane: number): number {
  const {left, right} = gaps[gap] ?? {left: 0, right: 0}
  return (left + right) / 2 + (lane - ((counts[gap] ?? 1) - 1) / 2) * bandMetrics.laneSpacing
}

/**
 * Every link's runs in every state (`BandGeometry`): its source port, its trunk's lane, its corridor and arrival lanes
 * and its port on its target, its head's tip `outset` outside the target. A link back to an earlier column or within
 * one, which only a cycle draws, has none: the caller routes it around the cards.
 */
export function bandGeometry(
  plans: readonly BandPlan[],
  layout: Pick<BandLayout, 'gaps'>,
  corridorLane: ReadonlyMap<string, number>,
  gapLanes: ReturnType<typeof bandGapLanes>,
  outset = cardBorderOutset(),
): Map<string, BandGeometry>[] {
  const states: Map<string, BandGeometry>[] = []
  for (const plan of plans) {
    if (plan.kind === 'other') continue
    const {from, to} = plan
    const start = {x: from.box.x + from.box.width, y: gapLanes.departs.get(trunk(plan.link)) ?? bandPortY(from.box)}
    const endY = gapLanes.ports.get(arrival(plan.link)) ?? bandPortY(to.box)
    const tipX = to.box.x - outset
    const lane = laneX(layout.gaps, gapLanes.counts, from.column, gapLanes.lane.get(`from:${trunk(plan.link)}`) ?? 0)
    const geometry: BandGeometry =
      plan.kind === 'adjacent'
        ? {kind: 'adjacent', start, lane, endY, tipX}
        : {
            kind: 'skip',
            start,
            out: lane,
            corridor: approach(plan, corridorLane, gapLanes.departs),
            into: laneX(layout.gaps, gapLanes.counts, plan.arrive, gapLanes.lane.get(`to:${arrival(plan.link)}`) ?? 0),
            endY,
            tipX,
          }
    ;(states[plan.state] ??= new Map()).set(plan.link.key, geometry)
  }
  return states
}
