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

// columns.ts

/** Characters a row's label column takes: at least `least`, at most `most`, past which a label is cut. */
export const labelColumns = {least: 6, most: 18}

// marks.tsx, share.tsx, share-diff.tsx

/** Hundredths in a whole: a share written as a percentage. */
export const percentScale = 100

// share.tsx, share-diff.tsx

/** The donuts' centre in their 320 × 320 view box. */
export const donutCentre = 160
/** A revision's donut: its ring's outer and inner radius, in view-box units. */
export const shareRing = {outer: 120, inner: 74}
/** Diff mode's two rings: After's outside, Before's inside it. */
export const diffRings = {after: {outer: 122, inner: 92}, before: {outer: 84, inner: 62}}

// timeline.ts

/**
 * When an arriving language's slot opens, its slice fades in and its color mixes in, as shares of its own step; a
 * leaving one's run the other way. The fade starts only once the slot is 95% open (and the slot closes once the fade is
 * 95% done).
 */
export const arrivalWindows = {size: [0, 0.55], opacity: [0.45, 0.7], mix: [0.7, 1]} as const
export const departureWindows = {size: [0.45, 1], opacity: [0.3, 0.55], mix: [0, 0.3]} as const
