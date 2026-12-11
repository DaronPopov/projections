// Named sizes, thresholds, limits and timings of this package (docs/maintainers/linting.md#rules-of-our-own).

// circles.tsx

/** Most flags drawn on one circle; its accessible name lists them all. */
export const flagLimit = 4
/** Room a dot keeps from its circle's edge, clear of the change ring drawn just inside it. */
export const ringClearance = 1.5

// controls.ts

/** Most top-level folders offered as their own show/hide control. */
export const folderControlLimit = 24

// document.ts

/**
 * Least palette weight one side of an entity gives its category, so an empty file's category still ranks among those
 * that hold bytes.
 */
export const leastCategoryWeight = 1e-9
/** Palette weight of a flag's category: listed, but coloured after every category a file belongs to. */
export const flagCategoryWeight = 1e-12

// files.ts

/** Half a byte: a size difference smaller than this rounds to no bytes, so it is no size change. */
export const byteRounding = 0.5

// labels.ts

/** Fewest characters an abbreviated folder name keeps, ellipsis included; its tooltip has the whole path. */
export const shortestFolderName = 4
/** How far a name's line reaches above and below its middle, in ems of the label font. */
export const labelHalfLine = 0.7
/** How far a name along a circle's arc reaches past the arc's ends, in ems: half a character. */
export const arcEndReach = 0.5
/** How far inside a circle's edge the first straight-across name sits, in ems. */
export const edgeInset = 1.1
/** Where the last straight-across name tried sits: this share of the radius from the centre, halfway in. */
export const halfwayIn = 0.5
/** Float rounding kept off a straight-across name's reach, so a line exactly at it stays inside the circle. */
export const labelEpsilon = 1e-6

// pack/arrange.ts

/** Siblings past this many pack with d3's front-chain packing instead of relaxation, which is quadratic. */
export const relaxLimit = 160
/** Float rounding in circle distances: circles within this of touching touch, and coincident centres are this far apart. */
export const distanceEpsilon = 1e-9
/** A warm start places a new circle this share of the spread out, nearer the settled circles than a cold start does. */
export const warmSpread = 0.5

// pack/packing.ts

/** Smallest radius drawn, CSS px, so empty files stay visible and selectable. */
export const minimumRadius = 1.25
/**
 * Space between circles, as a share of the mean radius of the circles it
 * separates: between top-level items, inside folders holding folders and
 * inside folders holding only files. Relative spacing keeps the packing the
 * same shape at every scale, so one layout fits any area.
 */
export const topGap = 0.14
export const folderGap = 0.16
export const fileGap = 0.08
/** Space kept between the packing and the edge of its area, CSS px. */
export const margin = 8
/** Least total value a packing is scaled by, so an empty tree never divides by zero. */
export const leastTotal = 1e-9

// stage.ts

/** The smallest area packed, CSS px. */
export const minimum = {width: 300, height: 220}
/** Height a content-sized host gets, as a share of the width (square on narrow screens). */
export const preferredAspect = 0.62

// transition.ts

/** A circle fainter than this, or smaller than `invisibleRadius` (CSS px), is not drawn. */
export const invisibleOpacity = 1e-6
export const invisibleRadius = 0.05

// view.tsx

/** Most circles drawn; the smallest beyond it are left out with a notice. */
export const circleLimit = 6000
