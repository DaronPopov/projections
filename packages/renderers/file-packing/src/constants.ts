// Named sizes, thresholds, limits and timings of this package (docs/maintainers/linting.md#rules-of-our-own).

// circles.tsx

/** Most flags drawn on one circle; its accessible name lists them all. */
export const flagLimit = 4
/** Room a dot keeps from its circle's edge, clear of the change ring drawn just inside it. */
export const ringClearance = 1.5
/** Space between the parts of a status line (two statuses, or the changes a modified item names), CSS px. */
export const statusPartGap = 8

// controls.ts

/** Most top-level folders offered as their own show/hide control. */
export const folderControlLimit = 24

// labels.ts

/** Fewest characters an abbreviated folder name keeps, ellipsis included; its tooltip has the whole path. */
export const shortestFolderName = 4
/**
 * Smallest radius of a named file with room for a status line below its name, CSS px: its name is lifted to make that
 * room, and a status that doesn't fit the line takes its glyph there instead.
 */
export const statusLineRadius = 30

// pack/arrange.ts

/** Siblings past this many pack with d3's front-chain packing instead of relaxation, which is quadratic. */
export const relaxLimit = 160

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

// stage.ts

/** The smallest area packed, CSS px. */
export const minimum = {width: 300, height: 220}
/** Height a content-sized host gets, as a share of the width (square on narrow screens). */
export const preferredAspect = 0.62

// view.tsx

/** Most circles drawn; the smallest beyond it are left out with a notice. */
export const circleLimit = 6000

// ink.ts

/** sRGB channel value at or below which the WCAG relative-luminance curve is linear. */
export const srgbLinearLimit = 0.04045
/** The divisor of that linear segment. */
export const srgbLinearScale = 12.92
/** The offset, scale and exponent of the sRGB transfer curve above the linear segment. */
export const srgbCurve = {offset: 0.055, scale: 1.055, exponent: 2.4}
/** The flare WCAG adds to both luminances of a contrast ratio. */
export const contrastFlare = 0.05
/** Largest value of an 8-bit colour channel. */
export const channelMax = 255
/** Red, green and blue in `#rrggbb`: where each starts, and its WCAG relative-luminance weight once linear. */
export const luminanceChannels = [
  {start: 1, weight: 0.2126},
  {start: 3, weight: 0.7152},
  {start: 5, weight: 0.0722},
] as const
/** Radix of a hexadecimal channel. */
export const hexRadix = 16

/**
 * A changed file's change ring, drawn at its edge outside its language fill, and the neutral gap between them (the
 * ground shows through it), CSS px: so the change hue touches only neutral. The width is the ring's stroke in CSS.
 */
export const offsetRing = {width: 3, gap: 2.5}
/** Most of a small circle's radius the offset ring and its gap take, so its fill stays visible. */
export const offsetRingShare = 0.4
