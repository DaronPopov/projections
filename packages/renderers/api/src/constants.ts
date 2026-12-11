// Named sizes, thresholds, limits and timings of this package (docs/maintainers/linting.md#rules-of-our-own).

// model.ts

/** Most declarations a list draws: past it, every change and the declarations containing it, then the rest up to it, so only unchanged declarations are left out (kit `listCap`). */
export const declarationLimit = 500
/**
 * Above this many rows drawn, a list is compact: a nested declaration is named by its qualified name on one line rather
 * than its label with its qualified name under it, and rows are closer, so a long list of operations or properties
 * stays readable at a glance.
 */
export const compactRows = 30

// overload-merge.ts

/** Two overloads at least this alike (`tokenSimilarity`) are one overload changed, rather than one removed and one added. */
export const overloadSimilarity = 0.5
/** Above this many pairs of overloads that changed, or token pairs between them, they are matched by equality alone. */
export const overloadBudget = 10_000
/** Above this many token pairs across two lists of overloads (tokens before × tokens after), they are matched by equality alone. */
export const similarityBudget = 2_000_000

// signature-view.tsx

/** Above this many changed fields, a row lists these and counts the rest. */
export const dataChangeLimit = 6

// tokens.ts

/** Above this many token pairs two texts are compared as wholes. */
export const tokenBudget = 250_000
/** How much work the token diff may do, in token pairs compared, per pair of its budget: a bound for the longest texts. */
export const tokenWorkFactor = 4

// names.ts

/** The most times a readable ID is percent-decoded: an ID nests others, each encoded once more than the one around it. */
export const mostIdDecodings = 8

// name-fit.ts

/**
 * A signature at most this many of its lines tall is one line: line boxes round, and a changed run's tint or a struck
 * value can add a few pixels, never half a line.
 */
export const oneLineFactor = 1.5
