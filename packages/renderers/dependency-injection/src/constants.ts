// The dependency-injection renderer's sizes, thresholds and limits, each named and documented in one place.

import type {Lifetime} from './model.js'

/**
 * Cards a composition draws at most, of both revisions together (`diCap`). Only these are laid out, routed and measured,
 * so a container of thousands of registrations costs what this many cards cost; the host's table presents the complete
 * model.
 */
export const diUnitLimit = 400

// card.tsx

/** Space between the frame and a fitted composition, CSS px. */
export const diPadding = 16

// geometry.ts

/** Space between two dependencies on a change line. */
export const pillGap = 10

// flow.ts, diff-text.ts

/**
 * Float rounding when counting the characters a width holds: a width of exactly n advances, give or take rounding,
 * holds n.
 */
export const fitRounding = 1e-9

// lifetime-mark.ts

/** How many blocks a lifetime's mark stacks. */
export const blockCount: Record<Lifetime, number> = {singleton: 1, scoped: 2, transient: 4, unknown: 1}

// transition.ts

/** How near 0 or 1 a crossfade's progress counts as settled at that end, so rounding never leaves a unit a hair short of it. */
export const endSnap = 1e-9

// lifetime-bands.ts, band-routes.ts, band-scene.ts, bands-view.tsx: the lifetime bands (the Layout setting)

/** The bands' geometry, in card units. */
export const bandMetrics = {
  /** The label column's width, at the left of the cards. */
  gutter: 196,
  /** Space between bands. */
  bandGap: 12,
  /** A band's padding above and below its cards, before any corridor lanes. */
  padding: 22,
  /** Space between two cards stacked in one cell. */
  stackGap: 22,
  /** A column gap's width before its lanes widen it. */
  columnGap: 96,
  /** Space between lanes in a column gap or a corridor. */
  laneSpacing: 9,
  /** Space between a gap's edge and its first lane: room for a run's turn and an arrowhead's lead-in. */
  laneLead: 30,
  /** The most a card's arrivals are spread apart down its left side. */
  arrivalStep: 12,
  /** How far its first and last arrivals stay inside its body, top and bottom together. */
  arrivalInset: 24,
}

/** The fewest cards a band's cell stacks before its depth wraps into another column. */
export const bandStackFloor = 6

/** How often the bands are laid out again for the room their corridors need, at most (it settles in one or two). */
export const corridorPasses = 3

/** How far apart two points of a route may be and still be one, in card units. */
export const routeEpsilon = 0.01

/** A percentage's whole, for CSS `color-mix`. */
export const percent = 100

/** How finely a captive arrow's strength is rounded, as the kit rounds emphasis: to a thousandth. */
export const captiveSteps = 1000

/** The opacity below which a mark isn't drawn. */
export const faint = 0.01

/** How much faster than its card moves the outline it leaves fades in: whole by a quarter of the way. */
export const ghostReveal = 4

/**
 * The step slots of a step whose card moves make a dependency captive or release one (`diStepSlots`), so its cards
 * travel between bands at about the pace a step of one slot moves, and its captive arrows turn after they land.
 */
export const captiveBeatSlots = 2.2

/**
 * A captive beat's motion (a step of `captiveBeatSlots`): its cards move over the first `move` of it, then, after a
 * moment landed, its captive arrows and their marks draw in over `arrow`, and it settles before the step's hold.
 */
export const captiveBeat = {move: 0.6, arrow: [0.7, 0.92]} as const

/** A captive dependency's mark: its circle's radius, in card units. */
export const captiveMarkRadius = 7.5

/** The space around the bands, in card units, as the composition leaves around its cards. */
export const bandMargin = 28

/** A band's name and meaning at its left: the mark's left and height, and the text's left and baselines from its top. */
export const bandLabel = {markX: 18, markHeight: 34, textX: 36, name: 13, meaning: 31, scope: 49}
