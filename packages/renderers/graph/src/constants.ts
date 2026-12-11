// Named sizes, thresholds, limits and timings of this package (docs/maintainers/linting.md#rules-of-our-own).

// architecture/limits.ts

/** Above this many components (cards that aren't boundaries), a comparison's unchanged boundaries collapse. */
export const collapseAbove = 40
/**
 * Above this many components, one revision's boundaries collapse too. Up to it every component is drawn, and the
 * canvas opens at the readable text floor on its top row: one revision has no changes for collapsed boundaries to set
 * apart, and a row of summary cards would need a click on each to read. Past it, routing every relationship takes too
 * long to open, and far too long for `projections check`, which lays a document out dozens of times (an architecture
 * of 70 components and 180 relationships takes 0.8 s a layout in Node, several times that on a CI runner's browser).
 */
export const oneRevisionCollapseAbove = 60

// dependencies/view.tsx

/**
 * Lines a package name wraps onto, after its dots: NuGet's long dotted IDs (`Microsoft.Extensions.Logging.Abstractions`)
 * show whole on narrower cards instead of cut short on one line.
 */
export const packageLabelLines = 3

/**
 * The longest package name a summary card's note names before its count (`stringio: +15 dependents`), in characters:
 * about what the note's line holds beside its kind on the narrowest card. A longer name
 * (`@opentelemetry/instrumentation-http`) would run past the card's edge, where a diff card doesn't cut the note, so the
 * note says the count alone (`+15 dependents`); the fold's card names its packages when it opens.
 */
export const reachNoteNameLimit = 16

// facts/fields.ts

/** Choice values longer than this aren't offered (the protocol's limit), so neither are fields with longer pointers. */
export const choiceLength = 64
/** Most fields offered per control, within the protocol's 50 choices beside `none` and `kind`. */
export const fieldLimit = 40
/** Hex digits of a Git commit a package card shows, as Git abbreviates one. */
export const shortCommitLength = 12

// facts/changes.ts

/** The least number a card's change reads compactly (`12K`): a thousand. */
export const compactFrom = 1000

// facts/icons.ts

/** The most unknown icon names a notice lists before counting the rest, and how much of each name it quotes. */
export const listedIconNames = 5
export const quotedNameLength = 40

// facts/numbers.ts

/** Fraction digits a compact number tries, least first, before it is written out in full. */
export const compactFractionDigits = [1, 2, 3] as const
/** Fraction digits a number written out in full keeps at most: every one a double can hold. */
export const fullFractionDigits = 20
