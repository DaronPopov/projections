// SDK-wide constants: named sizes, thresholds, limits and timings (docs/maintainers/linting.md#rules-of-our-own), grouped
// by the module that uses them.

/** Steps per CSS pixel that coordinates and sizes a renderer reports are rounded to: hundredths of a pixel. */
export const pixelSteps = 100

// client/details.ts

/**
 * Characters kept free for the envelope and a message's other fields when filling one to `rendererLimits.messageBytes`
 * (`fittingDetails`).
 */
export const envelopeRoom = 512

// client.ts

/**
 * The longest a renderer waits for the bundled fonts (Projector Sans and Mono) to load before it connects anyway,
 * drawing in fallback faces, in milliseconds.
 */
export const bundledFontsTimeoutMs = 3000

// icons.ts

/** The longest icon token value a host may send (an SVG data URL), in UTF-16 code units. */
export const iconTokenLength = 4096
/**
 * The stroke every badge glyph is drawn with, in the badge's 24-unit box (its disc a circle of radius 11 at its
 * centre): 1.83px at 16px and 1.6px at 14px, heavy enough that the cut reads at text size and light enough that the
 * counters of the ring arrow and the eye stay open.
 */
export const badgeStrokeWidth = 2.75

// interactions/anchors.ts

/** Most annotated items whose anchors are reported, among those visible. */
export const annotatedAnchorLimit = 200
/** Sustained and burst rate of anchors for annotated items, within the host's message budget. */
export const annotatedAnchorRate = 40
export const annotatedAnchorBurst = 80

// interactions/badges.ts

/** Badge counts above this show as `99+`; the accessible name keeps the exact count. */
export const badgeCountLimit = 99
/** Space between badges that share a corner (an element's own item's and its aliases', see `entityAliasesAttribute`). */
export const badgeGap = 4

// interactions/badge-style.ts

/**
 * A diamond badge's smallest box, in CSS px: square, larger than a round badge's 20px so the turned square inside it
 * (`badgeDiamondInset`) is larger than that disc and draws the eye, a rule violation's mark.
 */
export const badgeDiamondSize = 28
/**
 * How far inside its box a diamond badge's square sits, in CSS px: at the smallest box a 20px square, whose diagonal
 * (28.3px) spans the 28px box once turned 45°. A whole pixel on each side, so the square's own edges are whole.
 */
export const badgeDiamondInset = 4
/** A diamond badge's room on either side of its count, in CSS px: half a digit's height, so a wider count still fits inside its slanted sides. */
export const badgeDiamondPadding = 5
/** The diamond's corner radius, in CSS px: slightly rounded, still a diamond. */
export const badgeDiamondRadius = 3

// interactions/pulse.ts

/** How long the pulse on an item selected in another pane or view lasts, in milliseconds. */
export const pulseMs = 900

// presentation.ts

/**
 * The smallest text, in CSS px, a zoomable canvas (a scroll container marked
 * `data-zoom`) opens with. It opens fitted, everything in view, unless that
 * draws its smallest text below this: then it opens zoomed until that text is
 * this size, at the content's start (its top left, or the top centre of a
 * centred layout), and the person scrolls and pans the rest; a diff, or a host's
 * focus (`RendererFocus`), opens on its changes instead. Fit to view still
 * shows everything, however small. The kit's `useStageZoom` applies it and the
 * built-in `opens-fitted` check verifies it. Added on 2026-11-10, the day
 * always fitting was adopted, after fitting drew the largest graphs' text at
 * 2-6 px.
 */
export const openingFloorPx = 8

// presentation/code-text.ts

/** The fewest plain words `readsAsProse` reads as a sentence, with a word such as "the" among them. */
export const proseMinimumWords = 4
/** As many plain words as `readsAsProse` reads as prose without a sentence's capital, full stop or function word. */
export const proseCertainWords = 6

// presentation/progress.ts

/**
 * How a step uses its motion (`stepProgress`, after any reading lead), as
 * fractions of the step's own progress: leaving items fade out first, shared
 * motion (layouts, values, rewiring) happens in the middle, and arriving items
 * fade in last, so nothing that is about to leave or has just arrived is ever
 * caught mid-motion.
 */
export const stepPhases = {fadeOut: [0, 0.3], move: [0.3, 0.7], fadeIn: [0.7, 1]} as const

// protocol/frame.ts

/** Bounds the host enforces on renderer-to-host messages. */
export const rendererLimits = {
  /** Bounds of a declared `pace.stepMs`. */
  paceStepMs: {min: 300, max: 5000},
  /** Largest renderer-to-host message, measured as UTF-16 code units of its JSON. */
  messageBytes: 64 * 1024,
  /** Sustained renderer-to-host messages per second; a burst of this size is allowed. */
  messagesPerSecond: 240,
  /** Longest selection ID, file path or error message. */
  textLength: 4096,
  /** Most step boundaries a renderer may declare. */
  steps: 1000,
  /** Bounds of a reported content `aspect` ratio (width / height). */
  aspect: {min: 0.01, max: 100},
  /** Requested frame height bounds, in CSS pixels. */
  minHeight: 120,
  maxHeight: 20000,
  /** Most declared controls, and most choices per control. */
  controls: 32,
  choices: 50,
  /** Most matching IDs a host sends in one `filter`; beyond this it sends `null` and only the query. */
  filterIds: 20000,
  /** Most theme tokens a host may send. */
  themeTokens: 256,
  /** Longest theme token value, except icon tokens (`iconTokenLength`). */
  tokenLength: 512,
  /** Most annotated items in one `annotations` message. */
  annotations: 10000,
  /** Longest annotation label. */
  annotationLabel: 64,
  /** Largest annotation count. */
  annotationCount: 1_000_000,
  /** Most legend items, and the longest legend label or title. */
  legendItems: 24,
  legendLabel: 64,
  /** Most figures in one `summary`, and the longest summary noun or kind. */
  summaryItems: 32,
  summaryNoun: 64,
  summaryKind: 256,
  /** Most item IDs one summary fact filters to. */
  summaryFactIds: 1000,
  /** Longest summary fact description. */
  summaryDescription: 256,
  /**
   * Most sections in one `details` message, most items in a section, and the longest section title or field label. A
   * passage, line or value is at most `textLength` characters.
   */
  detailsSections: 16,
  detailsItems: 200,
  detailsLabel: 80,
  /** Largest absolute anchor or scroll coordinate, in CSS pixels. */
  maxCoordinate: 1_000_000,
  /** Time the host waits for `ready` after the frame loads, in milliseconds. */
  readyTimeoutMs: 10_000,
  /** Time a renderer waits for the host's `document` after a `document-request`, in milliseconds. */
  documentTimeoutMs: 10_000,
} as const

// schedule.ts

/**
 * Nominal spacing between consecutive step centres (a step's *slot*), and the
 * headroom kept before the first and after the last so entering and leaving
 * entities have room to fade while the host's change highlighting is at full
 * strength. A short sequence keeps the nominal cadence near the midpoint
 * rather than stretching to fill the interval; a long one compresses to fit.
 */
export const STEP_GAP = 0.2
export const EDGE_HEADROOM = 0.16
/**
 * The hold policy: the share of every step's slot in which nothing moves. Host
 * playback is continuous, so a still interval between consecutive windows is
 * what makes shapes visibly settle at each step while progress keeps moving.
 * The headroom before the first and after the last step is at least as long.
 * This is the one place step holds are decided; renderers never add their own.
 */
export const stepHoldShare = 1 / 3
/** Share of a reading part over which emphasis rises; it holds for the rest. */
export const READ_RISE = 0.2
/** Share of a step's motion over which its changes' emphasis rises when travel enters no reading part. */
export const EMPHASIS_RISE = 0.3

// word-diff.ts

/** The most tokens a passage may have to be word-diffed. */
export const maxTokens = 2000

// presentation/progress.ts

/**
 * Where a crossfade between two revisions turns: below it a step shows its before side, from it its after side
 * (`showsAfter`). Every renderer's crossfades turn here, so one revision never shows a mix of sides.
 */
export const crossover = 0.5

// schedule.ts

/** The middle of a comparison's progress, around which its steps are centred. */
export const timelineMiddle = 0.5

// timing.ts

/** The progress at a window's centre: a window's motion is half done at its time. */
export const windowMiddle = 0.5

// interactions/geometry.ts

/** How far apart, in CSS px, two anchors' edges may be and still be the same anchor: half a pixel. */
export const anchorTolerance = 0.5
