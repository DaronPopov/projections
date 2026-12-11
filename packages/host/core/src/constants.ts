// Host-wide constants: named sizes, thresholds, limits and timings (docs/maintainers/linting.md#rules-of-our-own), grouped
// by the module that uses them.

/**
 * How far, CSS px, the size a renderer reports its frame was painted at may be from the size the host laid the frame
 * out at and still be that size: the host lays frames out in fractions of a pixel, and a document's viewport is whole.
 */
export const frameSizeTolerance = 1

// app-theme.ts

/** The contrast steps between stacked surfaces, as the token set's defaults have them. */
export const raisedStep = 1.1
export const headerStep = 1.12
export const insetStep = 1.03

// attribution.ts

/** At most this many configuration files are named in an attribution notice (`attributionNotices`); the rest are counted. */
export const attributionNamedFiles = 5
/** A configuration file is named in an attribution notice only when its path is at most this many UTF-8 bytes. */
export const attributionNamedPathBytes = 256
/** Versions are named in an attribution notice only when each is at most this many UTF-8 bytes. */
export const attributionNamedVersionBytes = 64

// fit-plan/choose.ts

/** A more spacious plan is chosen again only once the bar is this much wider than that plan needs, so it doesn't flicker. */
export const toolbarHysteresis = 24

// frame/lifecycle.ts

/**
 * How long after its document loads a renderer has to say it is ready before the frame counts its document as not the
 * renderer's (a page the embedding browser put there instead): a renderer says so as its script starts, before then.
 */
export const unansweredLoadMs = 1500

// loading.tsx

/** The height a renderer frame starts at before the renderer requests its own (`RendererFrame`). */
export const loadingStageHeight = 480

// modes.ts

/** Distance of the stacked connector's gutter from the panes' left edge. */
export const connectorGutter = 8

// playback.ts

/** How long animated playback holds at each comparison step end, at 1× speed. */
export const stepHoldMs = 1200
/** How long looping playback holds at each endpoint before it reverses, at 1× speed. */
export const endpointHoldMs = 600
/** Holds never get shorter than this, whatever the speed, so they stay perceptible. */
export const minimumHoldMs = 250
/** How close two playback positions must be to count as the same step stop or endpoint (`playback.ts`). */
export const playbackStopEpsilon = 1e-6

// projection/create-projection.ts

/** How many reads one change may lead to (a report that changes the state is read again) before it is reported as not settling. */
export const settleRounds = 50

// projection/playback-lifecycle.ts

/** How far the playback position must move to count as moving, and how close it must be to an armed stop to reach it. */
export const playbackPositionEpsilon = 1e-9

// projection/timing.ts

/** Default travel time per step at 1× speed, for renderers that declare no `pace`. */
export const stepDurationMs = 1500
/** The shortest default playback travel, so a comparison with few steps still reads. */
export const minimumDurationMs = 4500

// projections-pane.ts

/** The narrowest a page offers the projections pane at, CSS px: narrower, a pinned pane would crush the stage. */
export const paneMinWidth = 900
/** How much wider than `paneMinWidth` the page must grow before a pane it dropped comes back, CSS px: the toolbar's. */
export const paneHysteresis = 32

// running.ts

/** How long a job runs before its indicator shows. */
export const runningDelayMs = 300
/** How long the indicator stays once shown, however soon the job ends. */
export const runningMinimumMs = 400

// stage/arrangement.ts

/** The other arrangement must fit the content this much larger before a stage switches to it, so it never flickers. */
export const arrangementHysteresis = 1.15
/**
 * The geometry `ProjectionStage` lays its panes out with (CSS px): label band, gaps and the stacked connector gutter.
 * `columnGap` is the gutter between left and right panes whose edge has no rule between them (`PaneEdge.between`);
 * with one, they meet at that 1px rule instead (`ruleGap`).
 */
export const paneGeometry = {band: 28, columnGap: 16, ruleGap: 1, rowGap: 20, gutter: 18}

// stage/body.tsx

/**
 * How far a pane chip sits from its pane's edge when the stage doesn't bleed: where renderers start their content, the
 * renderer kit's stage padding (`pk-stage`, `ContentView`) without a host `stage-inset`, so the chip's edge lines up
 * with the tables and cards under it.
 */
export const chipInset = 12

// stage/chip-text.tsx

/**
 * How much more readily a pane heading's subject gives up its width than its name: the subject is cut to nothing
 * before the name is cut at all (the name's share of the shrinking stays well under a layout unit until then).
 */
export const subjectShrink = 1_000_000

// stage/labels.tsx

/** `PaneLabel`'s inline padding, and so the gap between its heading's parts. */
export const labelPadding = 7
/** The chip's height and its gap below the frame's top edge, CSS px: as much as its inset at the side. */
export const chipHeight = 28
export const chipTop = 12
/** The chip's inline padding, CSS px, and so the gap between its heading's parts. */
export const chipPadding = 10

// stage/utility.tsx

/** How far the utility area sits from the stage's top, CSS px: as far as from its sides. */
export const utilityInset = 12
/**
 * How far it keeps from the stage's sides, CSS px: where renderers start their content (the kit's stage padding, as the
 * pane chips), so a bar as wide as the stage lines up with the tables and cards under it.
 */
export const utilitySide = 12

// theme-seed.ts

/** The longest seed accepted, as JSON text. */
export const themeSeedMaxLength = 4096

// ui/projections-pane.tsx

/** The pane's width, CSS px. */
export const paneWidth = 240
/** Its header's height, CSS px, with its bottom edge: the toolbar's row, so the two read as one band. */
export const paneHeaderHeight = 41

// ui/toolbar-layout.ts

/** The slider's minimum width, and the narrower minimum below `narrowToolbar`. */
export const sliderMinimum = {regular: 160, narrow: 120}
/** Below this toolbar width, CSS px, the slider keeps its narrower minimum. */
export const narrowToolbar = 480
/** In a second row, the slider spans at least this share of the row; a row that can't keep it holds less. */
export const playbackRowShare = 0.8

// ui/updating-chip.tsx

/** The gap between the chip and an overlay above it at the stage's top right, CSS px. */
export const updatingChipGap = 8

// ui/view/glass.ts

/** The glass's fill, as a share of its surface: muted text on it keeps at least 4.5:1 over a busy drawing. */
export const glassFill = 70

// ui/view/stage-foot.tsx

/** The foot's height with only the summary's row, CSS px: the bar's 28px (no rule above it) and the foot's edge above and below. */
export const summaryFootHeight = 30

// ui/view/toolbar-room.ts

/** The expanded filter field's width (`pj:w-56`) and the button it replaces. */
export const filterFieldWidth = 224
export const filterButtonWidth = 32

// ui/view/utility.tsx

/** The utility area's playback bar's height, CSS px: a 40px row (the 32px lens and its ring) inside a 1px edge. */
export const utilityBarHeight = 42
/** The widest the playback bar grows, CSS px: wider, a slider is harder to scrub, not easier. */
export const utilityBarWidest = 560
/** Below this room, CSS px, the bar keeps the play button and the slider and moves the steps and percent into its overflow. */
export const utilityBarCompactBelow = 440

// ui/views.tsx

/** How many items a view's list shows at first, and how many more each "Show more" adds. */
export const viewListPageSize = 100
