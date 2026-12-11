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

// registration-text.ts, registrations-card.tsx

/**
 * A card that lists its registrations (`listsRegistrations`) draws one row per registration, in card units: each row is
 * its implementation's name, then its lifetime pill (the kit's `textPill`) `pillLine` below the name's last baseline
 * (the name's descent, a gap and the pill's ascent); the next row's name is `step` below the row's last baseline, with
 * a rule `rule` below it, between the row and the next name. The resolved row's note sits `noteGap` after its pill, and
 * a changed row's status line (the kit's `SvgChangeStatus`) at the line's right, at least `statusGap` from the pill or
 * the note. `bandPad` is how far a row's band (its hit area and tint) reaches above its name's cap height. A row whose
 * pill shares its name's line (`placeRowLines`) keeps a lifetime mark at least `markMinimum` long, centred on that line,
 * so a transient row's four blocks stay legible.
 */
export const registrationRowMetrics = {pillLine: 18, step: 24, rule: 9, noteGap: 8, statusGap: 12, bandPad: 6, markMinimum: 20}

/**
 * What the last registration's row says beside its pill: a single injection (`GetService<T>`, a constructor parameter of
 * the service's type) gets the last registration. Scoped to single injection, as a collection injection
 * (`IEnumerable<T>`) gets every registration (see `collectionPrefix`), so it never claims one wins outright.
 */
export const resolvedNote = 'For single injection'

/** How a listing card's collection line begins, before its consumers' names (see `collectors`). */
export const collectionPrefix = 'All injected by'

/** The emphasis below which a change mark is not drawn: the host's highlighting is off, or has not reached it yet. */
export const markVisible = 0.01

/**
 * Why a transition card that lists registrations is drawn in a form both revisions share (the kit's `unionFormMark`):
 * it lists them in either revision if either has several, as tall as the taller revision's rows, so it never changes
 * form or size while scrubbing, and a registration's row moves rather than jumps.
 */
export const listingUnionForm =
  "A service registered more than once in either revision lists its registrations in both, as tall as the taller revision's rows, so its card never changes form or size while scrubbing."

/**
 * How a reordered registration's row moves (`listing-transition.ts`): over its link's step, it fades out at its old
 * place over the first `fade` of the step's move window, the rooms of its two places swap over the middle, and it fades
 * in at its new place over the last `fade`. It is never drawn while it passes the rows between, so none overlaps it.
 */
export const reorderShares = {fade: 0.2}

// transition.ts

/** How near 0 or 1 a crossfade's progress counts as settled at that end, so rounding never leaves a unit a hair short of it. */
export const endSnap = 1e-9
