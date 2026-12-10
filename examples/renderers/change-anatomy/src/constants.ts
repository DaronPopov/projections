/** A rename or move shared by at most this many sites opens listing them; a larger one opens folded to its one line. */
export const OPEN_CLUSTER_SITES = 3

/** Unchanged lines kept around each changed line of a real edit's diff; longer runs fold to a count. */
export const DIFF_CONTEXT_LINES = 2

/** The most line pairs a real edit's diff weighs (lines before × lines after); a larger one says it is too large. */
export const DIFF_MAX_CELLS = 250_000
