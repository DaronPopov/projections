// What the helper reports besides an extraction, in the extractor protocol's shapes
// (docs/contracts/extractors.md#failures-and-warnings): every failure, as a failure report on stdout, and
// warnings beside the extraction. The helper is bundled with nothing beside it, so it writes them itself, as the SDKs'
// `fail` and `warn` do; the Rust extractor that runs it passes both on.

/** A message about the examined revision, located where the helper knows where (relative to the project). */
export interface Diagnostic {
  readonly message: string
  readonly path?: string
  readonly line?: number
  readonly column?: number
  readonly code?: string
}

/**
 * A failure the helper understood: a summary and the first error it found, with the full explanation (every error and
 * what to do about them) as its message, which goes to stderr.
 */
export class ExtractorFailure extends Error {
  readonly summary: string
  readonly first: Diagnostic | undefined
  constructor(summary: string, first: Diagnostic | undefined, explanation: string, options?: ErrorOptions) {
    super(explanation, options)
    this.name = 'ExtractorFailure'
    this.summary = summary
    this.first = first
  }

  /** The failure report the helper writes to stdout before it exits. */
  report(): string {
    return JSON.stringify({protocolVersion: 0, failure: {summary: this.summary, ...(this.first ? {first: this.first} : {})}})
  }
}

/**
 * What the helper reports for `error`, whatever threw it: a failure it understood as it is, and any other (an entry
 * point it can't map to source, a configuration it can't read) summarized by its message's first line. Every failure
 * then reaches the runner with its reason rather than only the helper's exit status.
 */
export function failureOf(error: unknown): ExtractorFailure {
  if (error instanceof ExtractorFailure) return error
  const explanation = error instanceof Error ? error.message : String(error)
  const [line = ''] = explanation.split('\n', 1)
  const summary = line.trim() || 'The TypeScript helper failed without a message'
  return new ExtractorFailure(summary, undefined, explanation, {cause: error})
}

/** An extraction with the warnings reported beside it, which the runner takes off before it reads the extraction. */
export type Warned<T> = T & {readonly warnings?: readonly Diagnostic[]}
