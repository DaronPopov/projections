import {isAttributionNotice, type ExtractionChoice, type SavedComparison} from '@githubnext/projections-host'
import type {ExtractionDocument} from '@githubnext/projections-schemas'
import type {InspectorScenario} from '../types.js'
import type {InspectorDocument} from './props.js'
import {revisionKey, revisionLabel} from './revisions.js'

export interface Artifact {
  name: string
  choices: ExtractionChoice[]
  before?: string | undefined
  after: string
  notices?: string[] | undefined
  /** The renderer package scenario it presents, by ID. */
  scenario?: string | undefined
  /** A saved comparison's own result, presented for its pair as it was saved (see `useComparisonPair`'s `saved`). */
  saved?: ((before: ExtractionDocument, after: ExtractionDocument) => SavedComparison | undefined) | undefined
}

/** Extractions from a saved artifact: one extraction, or both sides of a comparison with that pair preselected and its notices. */
export function artifactChoices(document: InspectorDocument): {
  choices: ExtractionChoice[]
  before?: string
  after: string
  notices?: string[]
  saved?: (before: ExtractionDocument, after: ExtractionDocument) => SavedComparison | undefined
} {
  if (document.format === 'projections.extraction') {
    return {choices: [{key: revisionKey(document), label: revisionLabel(document), document}], after: revisionKey(document)}
  }
  return {
    choices: [
      {key: 'before', label: `Before · ${revisionLabel(document.before)}`, document: document.before},
      {key: 'after', label: `After · ${revisionLabel(document.after)}`, document: document.after},
    ],
    before: 'before',
    after: 'after',
    ...savedNotices(document),
    // Its comparison was checked as it loaded: shown as saved, whichever comparator made it.
    saved: (before, after) =>
      before === document.before && after === document.after
        ? {comparison: document.comparison, comparator: document.comparator}
        : undefined,
  }
}

/**
 * A saved comparison's notices without its attribution notices, which were worded for the pair as it was saved: the view
 * words them for whichever pair it shows (`viewNotices`), and none for one extraction.
 */
function savedNotices(document: Extract<InspectorDocument, {format: 'projections.comparison'}>): {notices?: string[]} {
  const saved = {
    mode: 'comparison' as const,
    before: document.before.extraction,
    after: document.after.extraction,
    comparison: document.comparison,
    ...(document.attribution ? {attribution: document.attribution} : {}),
  }
  const notices = (document.notices ?? []).filter(notice => !isAttributionNotice(saved, notice))
  return notices.length > 0 ? {notices} : {}
}

/** A renderer package scenario presented like a saved artifact: its extraction, or its pair. */
export function scenarioArtifact(scenario: InspectorScenario): Artifact | undefined {
  if (!scenario.after) return undefined
  const choices: ExtractionChoice[] = [
    ...(scenario.before ? [{key: 'scenario-before', label: 'Before', document: scenario.before}] : []),
    {key: 'scenario-after', label: scenario.before ? 'After' : scenario.title, document: scenario.after},
  ]
  return {
    name: scenario.title,
    choices,
    before: scenario.before ? 'scenario-before' : undefined,
    after: 'scenario-after',
    scenario: scenario.id,
  }
}
