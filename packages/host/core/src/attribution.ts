import {codeSpan, comparisonSides, type AttributionDifference, type ComparisonAttribution} from '@githubnext/projections-schemas'
import {attributionNamedFiles, attributionNamedPathBytes, attributionNamedVersionBytes} from './constants.js'
import type {ViewSubject} from './model.js'

/**
 * A comparison's attribution notices: the `lead`, when what produced its extractions differs besides the code (their
 * configuration files, the extractor's identity version or its release), which qualifies every change and so leads the
 * view; and the `note`, when a side was saved before Projections recorded what produced it, which is unknown, never a
 * difference. `packages/schemas/fixtures/attribution-notices.json` holds this wording to the CLI's
 * (`artifact::attribution_notices`).
 */
export interface AttributionNotices {
  lead?: string
  note?: string
}

const utf8 = new TextEncoder()
const bytes = (text: string) => utf8.encode(text).length

/**
 * The configuration files a difference names, as code, each with how it differs when it isn't simply changed: at most
 * `attributionNamedFiles`, and only paths of at most `attributionNamedPathBytes`, so a notice stays within a comparison's
 * notice length; the rest are counted. With none short enough, only how many: `2 files`.
 */
function configurationFiles(difference: Extract<AttributionDifference, {part: 'configuration'}>): string {
  const entries = [
    ...difference.changed.map(path => ({path, how: ''})),
    ...difference.added.map(path => ({path, how: ' added'})),
    ...difference.removed.map(path => ({path, how: ' removed'})),
  ]
  const named = entries
    .filter(({path}) => bytes(path) <= attributionNamedPathBytes)
    .slice(0, attributionNamedFiles)
    .map(({path, how}) => `${codeSpan(path)}${how}`)
  const more = entries.length - named.length
  if (named.length === 0) return more === 1 ? '1 file' : `${more} files`
  return more === 0 ? named.join(', ') : `${named.join(', ')} and ${more} more`
}

/** ` (<label>`before` → `after`)`, when both versions are short enough to name; nothing otherwise. */
function versions(label: string, {before, after}: {before: string; after: string}): string {
  if (bytes(before) > attributionNamedVersionBytes || bytes(after) > attributionNamedVersionBytes) return ''
  return ` (${label}${codeSpan(before)} → ${codeSpan(after)})`
}

/** What one difference says, lowercase, to join with the others. */
function clause(difference: AttributionDifference): string {
  if (difference.part === 'configuration') return `the extractor's configuration changed (${configurationFiles(difference)})`
  if (difference.part === 'identity') return `the extractor writes IDs differently${versions('identity version ', difference)}`
  return `a different Projections release extracted each side${versions('', difference)}`
}

/** What the differences may account for, given how many changes the comparison asks its reviewer to look at. */
function consequence(reviewable: number | undefined, source: 'it' | 'them'): string {
  if (reviewable === undefined) return `its changes may come from ${source} rather than from the code`
  if (reviewable === 0) return 'no change shows'
  if (reviewable === 1) return `this change may come from ${source} rather than from the code`
  return `these ${reviewable} changes may come from ${source} rather than from the code`
}

/** The note for the sides saved before Projections recorded what produced them. */
function note(unrecorded: ComparisonAttribution['unrecorded']): string | undefined {
  if (unrecorded.length === 0) return undefined
  if (unrecorded.length === 1) {
    return `The ${unrecorded[0]} extraction was saved before Projections recorded what produced it, so whether its configuration or extractor release differs from the other side's is unknown.`
  }
  return 'Both extractions were saved before Projections recorded what produced them, so whether their configuration or extractor release differs is unknown.'
}

/**
 * The notices for a comparison's attribution (`ProjectionEngine.attribute`, a saved comparison's `attribution`), given
 * its `reviewable` changes (`ComparisonReview.reviewable`; without a review, the changes aren't counted).
 */
export function attributionNotices(attribution: ComparisonAttribution, reviewable: number | undefined): AttributionNotices {
  const said = attribution.differences.map(clause)
  const lead = said.length > 0 ? `${leadClauses(attribution)}${consequence(reviewable, said.length === 1 ? 'it' : 'them')}.` : undefined
  const unrecorded = note(attribution.unrecorded)
  return {...(lead ? {lead} : {}), ...(unrecorded ? {note: unrecorded} : {})}
}

/** The lead's opening, what differs, up to what it may account for: `The extractor's configuration changed (`a`): `. */
function leadClauses(attribution: ComparisonAttribution): string {
  return `${attribution.differences
    .map(clause)
    .join('; ')
    .replace(/^./u, first => first.toUpperCase())}: `
}

/** A view's attribution notices, from its comparison's attribution and review; none for an extraction or without one. */
export function subjectAttribution(subject: ViewSubject): AttributionNotices {
  if (subject.mode !== 'comparison' || !subject.attribution) return {}
  return attributionNotices(subject.attribution, subject.review?.reviewable)
}

/**
 * The same attribution read the other way round, as a swapped comparison has it: what one side added the other removed,
 * and each version and unrecorded side on the other side.
 */
export function reversedAttribution(attribution: ComparisonAttribution): ComparisonAttribution {
  const differences = attribution.differences.map((difference): AttributionDifference => {
    if (difference.part === 'configuration') return {...difference, added: difference.removed, removed: difference.added}
    return {...difference, before: difference.after, after: difference.before}
  })
  const unrecorded = comparisonSides.filter(side => attribution.unrecorded.includes(side === 'before' ? 'after' : 'before'))
  return {status: attribution.status, differences, unrecorded}
}

/**
 * Whether one of a view's notices is one of its attribution notices, which it shows apart: its note, or a lead about
 * what differs between its sides, whatever count of changes it was worded with (a saved comparison's, by the CLI's
 * review). Since a saved comparison's notices were worded for the orientation it was saved in, those of the same
 * comparison swapped are too.
 */
export function isAttributionNotice(subject: ViewSubject, notice: string): boolean {
  if (subject.mode !== 'comparison' || !subject.attribution) return false
  return [subject.attribution, reversedAttribution(subject.attribution)].some(attribution => {
    const {note: unrecorded} = attributionNotices(attribution, undefined)
    return notice === unrecorded || (attribution.differences.length > 0 && notice.startsWith(leadClauses(attribution)))
  })
}
