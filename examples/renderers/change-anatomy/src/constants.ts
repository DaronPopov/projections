/** A rename or move shared by at most this many sites opens listing them; a larger one opens folded to its one line. */
export const OPEN_CLUSTER_SITES = 3

/** Unchanged lines kept around each changed line of a real edit's diff; longer runs fold to a count. */
export const DIFF_CONTEXT_LINES = 2

/** The most line pairs a real edit's diff weighs (lines before × lines after); a larger one says it is too large. */
export const DIFF_MAX_CELLS = 250_000

/** The space between batches, a step of the spacing scale. */
export const BATCH_GAP = 4

/** The space between the renames a site follows, a step of the spacing scale. */
export const RENAMES_GAP = 3

/** Lines of a real edit's diff shown before the rest folds behind a button, so long edits don't bury the batches below. */
export const DIFF_SHOWN_LINES = 16
