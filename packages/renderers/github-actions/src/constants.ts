// Named sizes, thresholds, limits and timings of this package (docs/maintainers/linting.md#rules-of-our-own).

// panels.ts

/** The most cells a matrix draws as grids; past it, its runs are listed (a matrix has at most 256 runs a revision). */
export const cellLimit = 1024

// stage.ts

/** Padding around the stage's content, in CSS px; at the top and bottom, at least this beside what the host overlays. */
export const stagePadding = 16

// straighten.ts

/** The least room kept between a card slid into line and its neighbours in the same column. */
export const slideClearance = 24
/** The least room kept between a card slid into line and any other arrow. */
export const routeClearance = 8
/** How close the straightened arrow may come to another arrow, away from where arrows meet at a card. */
export const shaftClearance = 4
/** How far from an arrow's ends other arrows may meet it: arrows into one card arrive at its edge together. */
export const endReach = 12

// direction.ts, straighten.ts

/** Half a CSS pixel: widths or shifts within this are equal, apart from layout's rounding (as the kit's). */
export const pixelTolerance = 0.5

// view.tsx

/** Where a view opens across before it is laid out, as a share of its width: centred. */
export const centredAcross = 0.5
