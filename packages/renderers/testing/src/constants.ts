// The testing package's sizes, thresholds and tolerances, named once and grouped by the module that uses them.

/**
 * The frames `stage-overflow` measures, CSS px: a desktop window (Playwright's Desktop Chrome) and the renderer gallery's
 * stage beside its list of examples and its notes at a 1440px window.
 */
export const stageOverflowWidths: readonly number[] = [1280, 748]
/** How many characters of a value a report shows before the separator it is about (`…References|,`). */
export const separatorContext = 12
/** CSS px a box's content may run past its width, from rounding, before the box counts as cutting it short. */
export const overflowSlack = 0.5

/** Milliseconds in a second, for saying a wait in seconds. */
export const MS_PER_SECOND = 1000

// measure/covered.ts

/** Most covered texts `coveredText` reports: enough to show the pattern, few enough to read. */
export const coveredReported = 10
/** How much of a covered text a report quotes, in characters. */
export const coveredQuoted = 40

// measure/card-insets.ts and checks/frame/card-insets.ts

/**
 * CSS px a card's top and bottom insets may differ by before `card-insets` reports them unequal: its first and last
 * lines of text are of different styles, whose line boxes sit up to a pixel or so off the box edges that place them.
 */
export const cardInsetSlack = 2
/** Steps per CSS px `cardInsets` rounds its insets to: tenths of a pixel. */
export const cardInsetSteps = 10
/**
 * CSS px a block's content height may be off a whole number of its lines and still count as lines of one height, and a
 * block's edge may be off the place its first or last line could be and still be taken as that line's (`cardInsets`):
 * the layout rounds text boxes and block edges to its own units.
 */
export const uniformLineSlack = 0.5
/**
 * The furthest a block's edge may be from where a first or last line's box would end, grown about its text, and still be
 * taken as that line's edge (`cardInsets`), as a fraction of the line height: far enough for text set off its line's
 * middle by its face's metrics, not so far that a block held taller than its line (a `min-height`) has its blank foot
 * taken as its line's.
 */
export const lineEdgeReach = 0.5

// measure/frames/merged.ts

/** The smallest box, CSS px either way, whose edge can lie against its frame's: smaller is an icon or a mark. */
export const mergedEdgeLeast = 8
/** Closer than this, CSS px, a box's edge lies against its frame's inside, and they read as one line. */
export const mergedEdgeReach = 1

// measure/frames/padding.ts

/**
 * Closer than this, CSS px, a line of text touches the side of the box that frames it (a group, a card): nothing pads
 * it. The kit sets content in by a space step or more, so a pixel of rounding never reaches it.
 */
export const framePaddingFloor = 2
/** How many characters of a text touching its frame a report quotes. */
export const framePaddingQuote = 40
/** Steps per CSS px a report rounds that text's inset to: tenths of a pixel. */
export const framePaddingSteps = 10

// checks/frame/opening.ts

/** The frame a zoomable renderer must open fitted in: about a VS Code tab at full width, and a phone. */
export const openingFrame = {height: 650, phoneHeight: 700}
/** Rounding slack in a measured text size, CSS px. */
export const floorTolerance = 0.05
/**
 * How far above the floor a canvas opened at it may draw its smallest visible text: the floor also counts text that
 * fades in later (a status tab, say), which can be a little smaller than what is drawn as it opens.
 */
export const floorReach = 1.25

// checks/style.ts

/** Theme tokens a smaller text may never go below; `font-size-xs` and labels are 12px, and existing kit text uses 11px. */
export const textFloor = 11
/** How far apart two colors may be (RGB distance, 0–255 channels) and still be the same theme token's. */
export const colorTolerance = 4

// checks/support.ts

/** Most problems a check reports one by one; the rest are counted (`… and n more.`). */
export const limit = 10

/** Most IDs one problem names; the rest go unnamed. */
export const namedIds = 3

/** Most items one problem names; the rest are elided (`…`). */
export const namedItems = 5

// measure/accents/hues.ts

/** Least chroma (0–255, scaled by alpha) a color needs to read as a hue rather than a neutral. */
export const leastChroma = 10
/** How far, in degrees of hue, a color may be from an accent family's hue and still be that family's. */
export const hueTolerance = 30

// measure/craft/boxes.ts

/** Closer than this, in CSS px, two boxes touch. */
export const touchingGap = 1.5
/** Box sides must overlap by more than this, in CSS px, to face each other. */
export const facingOverlap = 4

// measure/entities.ts

/** The renderer kit's stage padding when the host sends no `stage-inset`, CSS px: the space content may start below the top. */
export const stagePadding = 12

// measure/growing.ts

/** How far, CSS px, an element's box may move or resize when growing marks widen and still count as unmoved. */
export const growingTolerance = 0.5

// measure/hidden-lines.ts

/** Colors further apart than this (in any 8-bit channel) tell two lines apart: a change hue and the neutral edge, say. */
export const lineColorsApart = 48
/** A shared stretch longer than this (CSS px) hides one: shorter is where two lines meet or cross. */
export const hiddenLineLongest = 12

// measure/in-view.ts

/** A name this much in view shows whole: a hundredth less allows for edges that fall between pixels. */
export const wholeInView = 0.99
/** A status this little in view shows none of itself: a hundredth allows for an edge pixel's antialiasing. */
export const noneInView = 0.01

// measure/labels.ts

/** The tallest a chip, bar or button is, in CSS px: anything taller is a panel, whose text isn't centred in it. */
export const centredLabelTallest = 48
/**
 * How far apart the room above and below the capitals may be, in CSS px: half a pixel, the capitals a quarter pixel
 * off centre (half a device pixel at 2×), with room for layout's rounding to 1/64px.
 */
export const labelTolerance = 0.55

// measure/pane-marks.ts

/** How far, in CSS px, an edge's box may lie inside or outside its item's and still be that item's edge. */
export const edgeSlack = 4
/** The tallest a chip, pill or tag is, in CSS px (its status tab included): anything taller is a card. */
export const tallestChip = 48

// measure/pixels.ts

/** The tallest (or, across, widest) box whose centred contents are held to whole pixels: a bar, chip or button. */
export const wholePixelLargest = 48
/** The widest gap a centred child keeps from the box's edge: farther, it isn't centred in a control but laid out. */
export const widestGap = 16

// measure/region-insets.ts

/**
 * The least room, in CSS px, between a region's edge and the line boxes of text of several lines inside it: above and
 * below, and before its lines, where a block of text reads as set in from the tint (a card's own inset is more).
 */
export const regionInset = {block: 2, inline: 4}
/** How far an outline's offset may sit short of its width and still count as drawn inside its box: float noise. */
export const offsetSlop = 0.01
/** How far a line's box may reach past its region's and still count as inside it: a client rect's rounding. */
export const rectSlop = 0.5
/** How far short of `regionInset` a gap may fall and still pass: half a device pixel's antialiasing at 2x. */
export const insetSlop = 0.25

// measure/styles/edges.ts

/** The least alpha a fill, border, outline or shadow needs to draw a hard edge: fainter, it's a wash with no edge to see. */
export const hardEdgeAlpha = 0.01
/** How many of a flex or grid container's items must draw hard edges for its gaps to fall between two of them. */
export const hardEdgedItems = 2

// measure/subject-icons.ts

/** How many ancestors up an icon's word may be: past a wrapper that holds only the icon, to the line it leads. */
export const wordReach = 3

// measure/surfaces.ts

/** Lines shorter than this in both directions, in CSS px, are an icon's or a swatch's, not an edge. */
export const surfaceEdgeShortest = 24
/** The tallest a band or label surface is, in CSS px: anything taller is a panel. */
export const surfaceTallest = 48

// measure/surfaces/strokes.ts

/** Points sampled along a shape to tell whether it encloses any area. */
export const enclosureSamples = 16
/** How far, in user units, a sampled point may stray from a straight line through the others. */
export const straightnessTolerance = 0.5

// measure/surfaces/text.ts

/** How far, in CSS px, a band's sides may fall short of its unit's inner sides. */
export const bandReach = 1.5

// checks/frame/stage-frame.ts and measure/stage-frame.ts

/** The stage padding, CSS px, when the host sends no `stage-inset`: the kit's (`--projections-space-3`). */
export const stagePaddingFallback = 12
/** CSS px of rounding an edge or a scroll length may take before it counts as reaching the frame or scrolling. */
export const frameSlack = 1
/** The frame height, CSS px, `stage-frame` measures in: a pane a host sizes, as `opens-fitted` opens in. */
export const stageFrameHeight = 650
/** ms the host's selection takes to reach a renderer and be revealed: the SDK reveals it on the next frame. */
export const revealWait = 100

/**
 * How far, CSS px, a grid's tracks and every gutter between them may run past its content box and still count as
 * fitting it (`columnEnd` in measure/stage-insets.ts): tracks resolve to fractions of a pixel.
 */
export const gridTrackSlack = 0.5
