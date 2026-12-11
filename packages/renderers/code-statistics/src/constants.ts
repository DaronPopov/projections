// Named sizes, thresholds, limits and timings of this package (docs/maintainers/linting.md#rules-of-our-own).

// centre.tsx

/** The longest count a donut's hole shows whole (`999,999`); a longer one shows compact (`1.2M`) at every size. */
export const longest = 7

// renderer.tsx

/** Rows drawn at once; the host's table presents the complete model. */
export const statisticsRowLimit = 24

// share-diff.tsx

/**
 * The narrowest slice the rings draw, in view-box units along a ring's inner edge: wide enough that a one-line
 * language's color shows inside its change's edge. Diff mode draws still rings, so no slice jumps to it mid-motion.
 */
export const sliver = 6

// share.tsx and bars.tsx

/**
 * The least presence at which a fading language's slot is interactive: below it the slot is hidden from assistive
 * technology and its control leaves the tab order (`isInteractive`). Higher than the kit's `emphasisThresholds.present`
 * on purpose: a slot this faint is a sliver nobody can aim at.
 */
export const interactivePresence = 0.02
/** The narrowest arc a slice's change mark draws; a thinner one is left out rather than drawn as a hairline. */
export const leastShareArc = 0.001
