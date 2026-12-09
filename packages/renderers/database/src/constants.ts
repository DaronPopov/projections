// The database renderer's named numbers (see tools/scripts/constants-rule.mjs).

/**
 * The proportions, width to height, a wrapped schema aims for (`wrapRanks`): a desktop stage's (16:10), so fitting the
 * whole schema to such a stage draws it as large as the stage allows in both directions, and a snapshot of it is about
 * a screen's shape rather than a strip.
 */
export const wrappedAspect = 16 / 10

/** How finely `wrapRanks` settles a wrapped grid's height, CSS px: far finer than a card, so the grid it settles on is the nearest one. */
export const heightPrecision = 1

/** Where a crossing link runs in its slot of a rank's crossing band, as a share of the slot's height: its middle. */
export const slotMiddle = 0.5

/**
 * The size of the smallest text a card draws before the probe measures it (`defaultChrome.smallestText`), CSS px:
 * styles.css's `--projections-font-size-xs`.
 */
export const smallestTextPx = 12

/**
 * The widest a stack's gutter of link lanes may be, as a share of its cards' width (`stackServes`): half, so lanes take
 * at most a third of the drawing and a stack stays mostly cards. Past it, one-direction scrolling stops paying off (on
 * a 390 px phone, lanes would fill 40-50% of the screen and push the cards off its edge), and the schema wraps into
 * the grid instead. About 8 lanes at 390 px (owner decision 2026-12-08-database-narrow-stack).
 */
export const stackGutterShare = 1 / 2
