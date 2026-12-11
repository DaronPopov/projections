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
/**
 * Smallest radius of a named file with room for a status line below its name, CSS px: its name is lifted to make that
 * room, and a status that doesn't fit the line takes its glyph there instead.
 */
export const statusLineRadius = 30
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

// accent.ts

/**
 * How much of its language's color a file's fill keeps, mixed into the folder surface (OKLab, as CSS
 * `color-mix(in oklab)`): a muted background, so its name can be drawn in the language's full color. Approved at 40%.
 */
export const mutedShare = 0.4
/** Least WCAG contrast a label keeps against its fill: AA for small text. */
export const contrastFloor = 4.5
/** Halvings that find the lightness an accent ink reaches the floor at, and the most chroma that stays in sRGB. */
export const lightnessSteps = 24
export const chromaSteps = 16
/** How far outside 0–1 a linear sRGB channel may round and still count as in gamut. */
export const gamutTolerance = 1e-4
/** sRGB transfer below this linear value is linear (the inverse of `srgbLinearLimit`). */
export const linearSrgbLimit = 0.0031308
/** Linear sRGB to LMS, LMS (cube-rooted) to OKLab, and back (Björn Ottosson's OKLab). */
export const linearToLms = [
  [0.4122214708, 0.5363325363, 0.0514459929],
  [0.2119034982, 0.6806995451, 0.1073969566],
  [0.0883024619, 0.2817188376, 0.6299787005],
] as const
export const lmsToOklab = [
  [0.2104542553, 0.793617785, -0.0040720468],
  [1.9779984951, -2.428592205, 0.4505937099],
  [0.0259040371, 0.7827717662, -0.808675766],
] as const
export const oklabToLms = [
  [1, 0.3963377774, 0.2158037573],
  [1, -0.1055613458, -0.0638541728],
  [1, -0.0894841775, -1.291485548],
] as const
export const lmsToLinear = [
  [4.0767416621, -3.3077115913, 0.2309699292],
  [-1.2684380046, 2.6097574011, -0.3413193965],
  [-0.0041960863, -0.7034186147, 1.707614701],
] as const
/** Characters of a channel in `#rrggbb`. */
export const hexDigits = 2
/** The cube of OKLab's LMS response, and its root. */
export const lmsPower = 3

// changes.ts

/**
 * Most significant digits a weight is written with to tell its old and new values, and a non-zero difference, apart
 * (`0.0001 → 0.0002`): `toLocaleString`'s own limit.
 */
export const maxSignificantDigits = 21
