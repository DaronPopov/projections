// The schema layout's mode policy: which arrangement a schema takes at the frame's width, and how wide its cards are.
import {schemaMetrics} from './schema.js'
import {selfLoopRoom} from './links.js'
import {stackGutterShare} from './constants.js'
import type {LaneSharing} from './stack-layout.js'

/** How a schema's cards are arranged (`layoutPlan`), and how wide they are. */
export type LayoutPlan =
  /** Ranked columns, from referenced (principal) tables on the left to dependent tables on the right. */
  | {mode: 'columns'; cardWidth: number}
  /** One column of cards, its links in lanes along a left gutter `gutter` wide, shared as `sharing` says. */
  | {mode: 'stack'; cardWidth: number; gutter: number; sharing: LaneSharing}
  /** Ranked columns whose tall ranks wrap into more columns, a grid near `wrappedAspect` no wider than `room` (`wrapRanks`). */
  | {mode: 'wrapped'; cardWidth: number; room: number}

/** What a schema asks of the frame's width, as `layoutPlan` reads it. */
export interface LayoutDemand {
  /** How many ranks its tables take (`layerDepths`), across every stage. */
  ranks: number
  /** The width its widest card needs to show its text on one line. */
  need: number
  /** How many lanes its links take when stacked, sharing them as `sharing` says (`laneAssignments`); read only when a stack is considered. */
  lanes: (sharing: LaneSharing) => number
  /**
   * The scale at which its smallest text reaches the kit's opening floor (`openingFloorPx` over `TextChrome.smallestText`):
   * the view opens no smaller, however much fitting would shrink it (`useOpeningFloor`).
   */
  floor: number
  /** Whether a drawn link references its own table in any stage: a self-loop takes `selfLoopRoom` right of the cards. */
  selfLoops: boolean
  /**
   * How many lanes a stack's stages take as they are placed, sharing them as `sharing` says, at a card width: a stage
   * kept in the next one's order can take more than `lanes` counts. Left out, `lanes` is what a stack takes.
   */
  placedLanes?: (sharing: LaneSharing, cardWidth: number) => number
}

/**
 * A card's width in ranked columns: what its widest text needs on one line, never narrower than the usual card
 * (`maxCard`) nor wider than `maxContentCard`, and never more than each rank's share of the frame.
 */
export function columnCardWidth(available: number, ranks: number, need: number): number {
  const {rankGap, maxCard, maxContentCard} = schemaMetrics
  const share = Math.floor((available - (ranks - 1) * rankGap) / ranks)
  return Math.min(share, Math.max(maxCard, Math.min(need, maxContentCard)))
}

/**
 * A card's width in a stack: what its widest text needs on one line, never narrower than the usual stacked card
 * (`maxStackedCard`) nor wider than `maxContentCard`, and never wider than the frame beside the gutter, down to the
 * narrowest card (`minCard`).
 */
export function stackCardWidth(available: number, gutter: number, need: number): number {
  const {minCard, maxStackedCard, maxContentCard} = schemaMetrics
  return Math.max(minCard, Math.min(Math.max(maxStackedCard, Math.min(need, maxContentCard)), Math.floor(available - gutter)))
}

/** The gutter a stack's links take: its lanes and the innermost lane's distance from the cards; none without links. */
export function stackGutter(lanes: number): number {
  return lanes ? schemaMetrics.gutterPad + lanes * schemaMetrics.lane : 0
}

/** Whether every rank fits the frame's width side by side, at the narrowest card with the gap between ranks. */
export function ranksFit(available: number, ranks: number): boolean {
  const {rankGap, minCard} = schemaMetrics
  return ranks * minCard + (ranks - 1) * rankGap <= available
}

/**
 * Whether a stack's links leave it about its cards: its gutter of link lanes is no wider than half the cards beside it
 * (`stackGutterShare`), so lanes take at most a third of the drawing. A large schema's lanes (one for each foreign key
 * whose span overlaps another's) can outgrow any frame, leaving the cards a sliver at the right of a drawing that is
 * mostly lines; this compares the gutter with the cards, not with the frame, so the rule is the same at every width.
 */
export function stackServes(gutter: number, cardWidth: number): boolean {
  return gutter <= cardWidth * stackGutterShare
}

/**
 * A card's width in wrapped ranks: what its widest text needs on one line, never narrower than the usual card
 * (`maxCard`) nor wider than `maxContentCard`. The grid is wider than the frame whatever the card, so it takes no share.
 */
export function wrappedCardWidth(need: number): number {
  const {maxCard, maxContentCard} = schemaMetrics
  return Math.max(maxCard, Math.min(need, maxContentCard))
}

/**
 * The widest a wrapped grid may be: as wide as the frame shows at the opening floor (`LayoutDemand.floor`). A wrapped
 * schema is too large to fit any stage with its text readable, so it opens at that floor; no wider than this, it opens
 * across the frame and scrolls only down, never sideways, however narrow the frame. The frame's whole width when the
 * floor is no scale at all. A self-loop's room (`selfLoopRoom`), which the frame adds right of the cards, is kept out
 * of it when the schema draws one.
 */
export function wrappedRoom(available: number, floor: number, selfLoops = false): number {
  const frame = floor > 0 ? Math.floor(available / floor) : available
  return Math.max(0, frame - (selfLoops ? selfLoopRoom : 0))
}

/** The lane sharings a stack tries, in order (`layoutPlan`): a lane for each link first, then one for each target row. */
const laneSharings: readonly LaneSharing[] = ['link', 'target']

/**
 * The layout's mode policy, its rules in order:
 *
 * 1. **Ranked columns** when every rank fits the frame's width (`ranksFit`), cards `columnCardWidth` wide.
 * 2. **Stack** while its lanes, as planned and as its stages are placed (`placedLanes`), take at most a third of the
 *    drawing (`stackServes`): one column of cards, `stackCardWidth` wide,
 *    beside a gutter of link lanes (`stackGutter`), read by scrolling down. A lane for each link where that serves, else
 *    a lane for each target row its links share (`LaneSharing`), so a schema whose keys mostly reference a few hubs
 *    still stacks, and the many schemas that serve with a lane each keep it.
 * 3. **Wrapped ranks** otherwise: a stack would be mostly lines, so the schema takes the proportions of a stage instead,
 *    ranked columns whose tall ranks wrap (`wrapRanks`), cards `wrappedCardWidth` wide, the grid no wider than
 *    `wrappedRoom`.
 *
 * Every stage of a comparison takes the same plan, so they share a frame of reference.
 */
export function layoutPlan(available: number, demand: LayoutDemand): LayoutPlan {
  if (ranksFit(available, demand.ranks)) return {mode: 'columns', cardWidth: columnCardWidth(available, demand.ranks, demand.need)}
  for (const sharing of laneSharings) {
    const planned = stackGutter(demand.lanes(sharing))
    const cardWidth = stackCardWidth(available, planned, demand.need)
    if (!stackServes(planned, cardWidth)) continue
    // The gutter its stages take as placed, which the rule holds too: a stack that serves only as planned doesn't.
    const placed = demand.placedLanes?.(sharing, cardWidth)
    const gutter = placed === undefined ? planned : Math.max(planned, stackGutter(placed))
    if (stackServes(gutter, cardWidth)) return {mode: 'stack', cardWidth, gutter, sharing}
  }
  return {mode: 'wrapped', cardWidth: wrappedCardWidth(demand.need), room: wrappedRoom(available, demand.floor, demand.selfLoops)}
}
