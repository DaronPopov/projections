// The tools command line's sizes, named once.

/** Lines of a failed step's output shown with its error (`tools visual-diff`). */
export const failureTailLines = 20
/** Characters of a commit's hash shown in a progress line. */
export const shortCommitLength = 12
/** The most output, in bytes, gofmt or go vet may write before the `go` check stops reading it. */
export const goToolOutputBytes = 64 * 1024 * 1024
/** Files listed per workspace by `tools test --coverage`: those with the most uncovered lines. */
export const leastCoveredFiles = 5
/** Runner-minutes `ci replay` prices the renderer-coverage job at: an estimate (its build and the tests under coverage). */
export const rendererCoverageMinutes = 15
/** The percentage `tools test --coverage` reports when there is nothing to cover: none of it is uncovered. */
export const fullCoverage = 100
