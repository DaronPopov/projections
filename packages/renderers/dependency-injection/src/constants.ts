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

/**
 * What the stage fits when it draws no composition, CSS px: its empty-state message, as tall as the kit's
 * `.empty-state` (its `min-height`), and narrower than any stage, so it is never scaled: a content-sized frame is given
 * the message's height.
 */
export const emptyStage = {width: 160, height: 300}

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

/**
 * Units a composition has, of both revisions together, above which it groups them by module and folds every unchanged
 * module into one card (`foldModules`, deck decision 2026-12-08-large-di-legibility): 150 cards is about a screen of
 * them at the kit's opening floor, where a layered drawing still reads as a picture rather than a wall.
 */
export const diFoldThreshold = 150

/**
 * Cards a composition grouped by module draws at most (`foldModules`): when the units near its changes are more, a large
 * refactor, no fold makes it a picture to read at a glance, and its arrows between modules, each routed round the
 * frames it passes, would cost far more than the layered composition's, so it is drawn as before, capped (`diCap`).
 * The threshold's size, about a screen of cards at the kit's opening floor.
 */
export const diGroupLimit = diFoldThreshold

/** The prefix of a folded module's card ID, which no extraction's entity ID has (it isn't a `kind:` ID). */
export const diFoldPrefix = 'fold:'

/**
 * A module's frame around its cards, in card units: `pad` from the cards to its edge on every side but the top, where
 * its label's band is `header` tall; modules are `gap` apart, room for the arrows that run between them.
 */
export const moduleFrameMetrics = {pad: 16, header: 32, gap: 48}

/**
 * The shape modules are packed into (`layoutDiGroups`), width over height: a little wider than tall, as a screen and
 * the image `--png` draws are, so a container of many modules is a block of them rather than a column or a strip.
 */
export const moduleShelfAspect = 1.6

/**
 * Where a module's frame label sits in its band, from the frame's top left: the kit's compound boundary heading's; how
 * far above and below its baseline its text reaches; and how far right of it arrows into the cards below it arrive, so
 * none runs over it (`frameHeadings`).
 */
export const moduleFrameLabel = {x: 16, baseline: 22, ascent: 12, descent: 4, clearance: 8}

/**
 * A fold's card, one line (the kit's compact card, #660's `compactCardMetrics`): its height, the room inside its edges,
 * the gap between its label and its expander, and the expander's size, in card units; and its line's baseline below
 * the card's middle, so the line's capitals are centred in it (the kit's `capMiddle`, where its card icons sit).
 */
export const foldCardMetrics = {height: 28, inset: 10, gap: 6, expander: 14, baseline: 4.4}

/**
 * Room round a composition's cards and frames inside the stage's own padding, in card units, and the box it fits
 * when it has no cards.
 */
export const compositionMargin = 28
export const emptyComposition = {x: 0, y: 0, width: 960, height: 420}

/** How far in from the stage's edge a transition that opens at the text floor places its top-left card, in card units. */
export const openingInset = 12

/**
 * Keeping the view on a module the person opened or folded again (`useOpenModules`): how near the held drawn scale a
 * drawn one must be to count as it, and how many layouts the view waits for it before keeping the module in place
 * anyway (the zoom range may keep it from being drawn exactly).
 */
export const foldPlace = {tolerance: 1e-6, waits: 3}

// transition.ts

/** How near 0 or 1 a crossfade's progress counts as settled at that end, so rounding never leaves a unit a hair short of it. */
export const endSnap = 1e-9

// geometry.ts, diff-text.ts

/** A card's width and the gap between columns of cards, in card units: wider than a kit card, for type names. */
export const diCardWidth = 264
export const diColumnGap = 56
/** Where a card's text starts, from its left edge: after the lifetime mark. */
export const textInset = 27
/** How far above the midline between the kind line and the name the kind line's part of a card ends. */
export const headerLift = 3

// lifetime-mark.ts

/** The lifetime mark: its centre from the card's left edge, its width, the gap between its blocks, their corner radius and the cap height it starts at. */
export const lifetimeMarkMetrics = {inset: 14, width: 7, gap: 2.5, radius: 2, capHeight: 9}
/** The most blocks a mark draws, and the least height (and remaining length) a block is drawn at: rounding below it. */
export const blockLimit = 16
export const blockEpsilon = 0.01

// card.tsx

/** How far past its slack a turn's track may sit before the turn is cramped: rounding. */
export const trackTolerance = 0.01
/** Decimal places a mark block's key is written to. */
export const blockKeyDecimals = 3

// flow.ts

/** A run starts a new line when the room left on this one is under a full line divided by this: a third. */
export const freeLineDivisor = 3

// layout.ts

/** Passes that widen the gaps between wrapped columns before the layout settles for what it has. */
export const gapWideningPasses = 4

// renderer.tsx

/** Characters a key or note beside the name keeps at least, and at most: a key's, then a note's. */
export const besideName = {least: 6, key: 10, note: 16}
/** How far, in card units, a changed implementation's name rises out (and the new one in) as they crossfade. */
export const nameRise = 8

// wrap-gaps.ts

/** Bundles of arrows a wrapped gap holds side by side at its usual width; each more widens it by a track. */
export const bundlesPerGap = 3
