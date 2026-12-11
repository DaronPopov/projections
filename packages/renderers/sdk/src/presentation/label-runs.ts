// What an item's label is, run by run: code or text, as its extractor declared it. Renderers set each run in its font
// from this and never read the label's words to guess.
import {kindLabelFormat, undeclaredLabelFormat, type Extraction, type LabelFormat, type LabelPart} from '@githubnext/projections-schemas'

/** One run of a label in one format: `code` is set in the code font, `text` in the UI font. */
export interface LabelRun {
  /** The run's text: the runs of a label, in order, join to it. */
  text: string
  /** What the run is, which decides its font. */
  format: LabelFormat
}

/** What `labelRuns` reads of an item: its kind and label, how it declares the label's format, and its endpoints. */
export interface LabelledItem {
  /** The item's kind, whose label format a declared vocabulary may give. */
  kind: string
  /** The label; absent or empty, it has no runs. */
  label?: string | undefined
  /** What the whole label is, when the item declares it. */
  labelFormat?: LabelFormat | undefined
  /** The label as runs, when the item declares them; they take precedence over `labelFormat`. */
  labelParts?: readonly LabelPart[] | undefined
  /** A relationship's endpoints: an item with both is a relationship, whose kinds a vocabulary declares apart. */
  from?: string | undefined
  /** A relationship's target, with `from`. */
  to?: string | undefined
}

/** What `labelRuns` reads of the extraction an item comes from: the vocabularies it declares. */
export type LabelSource = Pick<Extraction, 'vocabularies'>

/** Runs with no empty text, and neighbours in one format joined into one run. */
export function normalizedRuns(runs: readonly LabelRun[]): LabelRun[] {
  const result: LabelRun[] = []
  for (const run of runs) {
    if (!run.text) continue
    const last = result.at(-1)
    if (last?.format === run.format) last.text += run.text
    else result.push({text: run.text, format: run.format})
  }
  return result
}

/**
 * The format an item's whole label has when it declares no parts: its own `labelFormat`, else the format the
 * vocabularies its extraction declares give its kind (`kindLabelFormat`), else code (`undeclaredLabelFormat`).
 */
export function wholeLabelFormat(item: LabelledItem, source?: LabelSource): LabelFormat {
  const collection = item.from !== undefined && item.to !== undefined ? 'relationships' : 'entities'
  return item.labelFormat ?? kindLabelFormat(source?.vocabularies, collection, item.kind) ?? undeclaredLabelFormat
}

/**
 * An item's label as runs of code and text, in order, normalised (`normalizedRuns`): its `labelParts` when it declares
 * them, else the whole label in `wholeLabelFormat`. An empty or absent label has no runs. The runs always join to the
 * label: parts that don't (the engine rejects them) give way to the whole label.
 */
export function labelRuns(item: LabelledItem, source?: LabelSource): LabelRun[] {
  const label = item.label ?? ''
  const parts = item.labelParts
  if (parts !== undefined && parts.length > 0 && parts.map(part => part.text).join('') === label) return normalizedRuns(parts)
  return normalizedRuns([{text: label, format: wholeLabelFormat(item, source)}])
}

/** The one format every run has, or `mixed` when they differ; `code` for no runs, as an undeclared label is. */
export function runsFormat(runs: readonly LabelRun[]): LabelFormat | 'mixed' {
  const formats = new Set(runs.map(run => run.format))
  if (formats.size > 1) return 'mixed'
  return runs[0]?.format ?? undeclaredLabelFormat
}
