// The lifetime bands of a composition, laid out and routed once (`bandScene`): the bands and their cards' slots, and
// every link's runs in the two states a transition moves between. The transition and diff mode both draw from it.
import {cardBorderOutset} from '@githubnext/projections-renderer-kit'
import {bandGapLanes, bandGeometry} from './band-gaps.js'
import {bandCorridors, planBandLinks, type BandGeometry, type BandLink, type BandSlot} from './band-routes.js'
import {corridorPasses} from './constants.js'
import {layerDepths} from './layout.js'
import {bandGapWidth, bandOrder, layoutBands, slotKey, type BandBox, type BandLayout} from './lifetime-bands.js'
import type {DiUnit, Lifetime} from './model.js'

/** A link drawn, by its key, with the revisions that draw it. */
export interface BandSceneLink {
  key: string
  from: string
  to: string
  side: 'before' | 'after' | 'both'
  /** How it is drawn (`BandLink.style`). */
  style: string
}

export interface BandSceneInput {
  ids: readonly string[]
  before: ReadonlyMap<string, DiUnit>
  after: ReadonlyMap<string, DiUnit>
  /** Both revisions' links as composed, for each unit's depth (the layered layout's `layerDepths`). */
  composed: readonly {from: string; to: string}[]
  /** The layered layout's positions, for each unit's order across its depth. */
  positions: ReadonlyMap<string, {x: number; depth: number}>
  links: readonly BandSceneLink[]
  /** A slot's card height. */
  heightOf: (id: string, side: 'before' | 'after') => number
  /**
   * Which links each state routes: in a `transition`, every link in both (one with every card at its Before slot, one
   * at its After slot), so a link moves with its cards whenever it shows; in a `diff`, Before's alone at Before's
   * slots (the links it removed, from the slots cards moved from) and the rest at After's.
   */
  states: 'transition' | 'diff'
  /** How far each head's tip stays outside its target card (see the kit's `cardBorderOutset`). */
  outset?: number | undefined
  /** The most cards a cell stacks (`BandLayoutInput.stack`). */
  stack?: number | undefined
}

export interface BandScene {
  layout: BandLayout
  /** Units with a slot in each revision's band: their lifetime changed. */
  moved: ReadonlySet<string>
  /**
   * The moved units with nothing between their two slots, which travel straight from one to the other. The rest cross a
   * band of cards (a transient that becomes a singleton passes the scoped band) and fade across instead.
   */
  travels: ReadonlySet<string>
  /** A unit's box in a revision: its slot there, or its only one. */
  box: (id: string, side: 'before' | 'after') => BandBox
  /** Each state's links' runs: Before's slots, then After's. */
  geometry: [ReadonlyMap<string, BandGeometry>, ReadonlyMap<string, BandGeometry>]
  /** The links neither state routes in the bands (a cycle's, back to an earlier column): routed around the cards. */
  others: ReadonlySet<string>
}

/** The revision a side isn't. */
const otherSide = (side: 'before' | 'after') => (side === 'before' ? 'after' : 'before')

/**
 * Lays a composition out in lifetime bands and routes its links. The bands' paddings hold their corridors and the
 * column gaps their lanes, so the layout is made three times: plain, to plan the corridors; with their room, to find
 * the gaps' lanes at their final heights; and with the gaps widened for them, which moves cards only sideways.
 */
export function bandScene(input: BandSceneInput): BandScene {
  const {ids, before, after, positions} = input
  const drawn = new Set(ids)
  const depth = layerDepths(
    [...ids],
    input.composed.filter(link => drawn.has(link.from) && drawn.has(link.to)),
  )
  // The layered layout's order across each layer: its rows top down, then left to right.
  const where = (id: string) => positions.get(id) ?? {depth: 0, x: 0}
  const ranked = ids.toSorted((a, b) => where(a).depth - where(b).depth || where(a).x - where(b).x)
  const order = new Map(ranked.map((id, index) => [id, index]))
  const moved = new Set(
    ids.filter(id => {
      const [a, b] = [before.get(id), after.get(id)]
      return a && b && a.lifetime !== b.lifetime
    }),
  )
  const lay = (corridors?: ReadonlyMap<Lifetime, {above: number; below: number}>, gaps?: number[]) =>
    layoutBands({ids, before, after, depth, order, heightOf: input.heightOf, corridors, gaps, stack: input.stack})
  const keyOf = (id: string, side: 'before' | 'after') => (moved.has(id) ? slotKey(id, side) : id)
  const slotsOf = (layout: BandLayout) => {
    const slots = new Map<string, BandSlot>()
    for (const [id, slot] of layout.slots) {
      for (const side of ['before', 'after'] as const) {
        const box = slot[side]
        const unit = side === 'before' ? before.get(id) : after.get(id)
        if (box && unit) slots.set(keyOf(id, side), {box, column: slot.column, band: unit.lifetime})
      }
    }
    return slots
  }
  const toward = towardBands(moved, before, after)
  // A link in a state joins its ends' slots in that state's revision, or the only slot an end has.
  const endOf = (id: string, side: 'before' | 'after') => {
    const has = side === 'before' ? before.has(id) : after.has(id)
    return keyOf(id, has ? side : otherSide(side))
  }
  const states = (['before', 'after'] as const).map(side =>
    input.links
      .filter(link => input.states === 'transition' || (side === 'before' ? link.side === 'before' : link.side !== 'before'))
      .map((link): BandLink => ({key: link.key, from: endOf(link.from, side), to: endOf(link.to, side), style: link.style})),
  )
  const plan = (layout: BandLayout) => planBandLinks(states, slotsOf(layout), layout.bands, toward)

  // Plain, then with room for the corridors, again while that changes which edge an arrow takes (it rarely does).
  let layout = lay()
  let corridors = bandCorridors(plan(layout))
  for (let pass = 0; pass < corridorPasses; pass++) {
    layout = lay(corridors.counts)
    const again = bandCorridors(plan(layout))
    const settled = sameCounts(again.counts, corridors.counts)
    corridors = again
    if (settled) break
  }
  const gaps = bandGapLanes(plan(layout), corridors.lane)
  layout = lay(
    corridors.counts,
    layout.gaps.map((_, gap) => bandGapWidth(gaps.counts[gap] ?? 0)),
  )
  const plans = plan(layout)
  const [first = new Map(), second = new Map()] = bandGeometry(plans, layout, corridors.lane, gaps, input.outset ?? cardBorderOutset())
  const final = layout
  return {
    layout: final,
    moved,
    travels: new Set([...moved].filter(id => clearPath(final, id))),
    box: (id, side) => {
      const slot = final.slots.get(id)
      return slot?.[side] ?? slot?.before ?? slot?.after ?? {x: 0, y: 0, width: 0, height: 0}
    },
    geometry: [first, second],
    others: new Set(plans.filter(item => item.kind === 'other').map(item => item.link.key)),
  }
}

/** Whether nothing lies between a moved unit's two slots, so it can travel straight between them. */
function clearPath(layout: BandLayout, id: string): boolean {
  const slot = layout.slots.get(id)
  if (!slot?.before || !slot.after) return false
  const top = Math.min(slot.before.y, slot.after.y),
    bottom = Math.max(slot.before.y + slot.before.height, slot.after.y + slot.after.height)
  const {x, width} = slot.before
  return [...layout.slots].every(
    ([other, {before, after}]) =>
      other === id ||
      [before, after].every(box => !box || box.x + box.width <= x || box.x >= x + width || box.y + box.height <= top || box.y >= bottom),
  )
}

/** Whether two corridor plans need the same lanes in every band. */
function sameCounts(a: ReadonlyMap<Lifetime, {above: number; below: number}>, b: ReadonlyMap<Lifetime, {above: number; below: number}>) {
  return [...a].every(([band, count]) => b.get(band)?.above === count.above && b.get(band)?.below === count.below)
}

/** For each slot of a moving card, the side of its band that faces the band it moves to. */
function towardBands(moved: ReadonlySet<string>, before: ReadonlyMap<string, DiUnit>, after: ReadonlyMap<string, DiUnit>) {
  const rank = (lifetime: Lifetime | undefined) => (lifetime ? bandOrder.indexOf(lifetime) : 0)
  const toward = new Map<string, 'above' | 'below'>()
  for (const id of moved) {
    const [a, b] = [rank(before.get(id)?.lifetime), rank(after.get(id)?.lifetime)]
    toward.set(slotKey(id, 'before'), b < a ? 'above' : 'below')
    toward.set(slotKey(id, 'after'), a < b ? 'above' : 'below')
  }
  return toward
}
