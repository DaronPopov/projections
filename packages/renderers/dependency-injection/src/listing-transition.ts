import type {ChangeStatus} from '@githubnext/projections-schemas'
import {smoothstep, stepProgress, type ScheduledStep} from '@githubnext/projections-renderer-kit'
import {entryLifetime} from './facets.js'
import {lifetimePattern, morphPattern, type LifetimePattern} from './lifetime-mark.js'
import type {DiRegistration, DiUnit} from './model.js'
import {collectionNotes} from './collection.js'
import {listingNote, registrationsText, type RegistrationRowText, type RegistrationsText} from './registration-text.js'
import {
  implementationChange,
  listsRegistrations,
  nameBefore,
  registrationRows,
  rowChangeParts,
  type RegistrationRow,
  type RowChange,
} from './registrations.js'
import type {Window} from './union.js'
import {crossfaded, showsAfter} from '@githubnext/projections-renderer-sdk/crossover'

/*
 * The transition's cards that list their registrations (`listsRegistrations`): laid out once, with room for every row
 * either revision has, so a card never resizes while scrubbing, and each row as it is at a moment (`DiRowFrame`).
 */

/** A transition card's rows, each with its place, and its layout. */
export interface DiTransitionListing {
  /** Each row, its place, and its implementation's own change (see `implementationChange`). */
  rows: {row: RegistrationRow; text: RegistrationRowText; implementation?: RowChange | undefined}[]
  layout: RegistrationsText
}

/**
 * A listing card's row at one moment: a row in both revisions stays, one alone fades in or out over its
 * registration's step, a changed lifetime crossfades over it, and the resolved note moves to the row a single
 * injection resolves over the unit's step. A card one revision alone has fades whole, its rows with it.
 */
export interface DiRowFrame {
  row: RegistrationRow
  /** The registration shown: After's once the row's step is half done, else Before's. */
  entry: DiRegistration
  text: RegistrationRowText
  /**
   * The revision whose implementation name shows: After's once the implementation's own step (a rename) is half done,
   * else once the registration's is.
   */
  revision: 'before' | 'after'
  /** The implementation's own change on a row whose registration is unchanged (a rename), marked as the row's is. */
  implementation?: RowChange | undefined
  /** The row's change, marked only on a card in both revisions. */
  status: ChangeStatus
  /** The row whose step its registration follows, for step-scoped emphasis. */
  stepRow: string
  /** The row whose step its implementation follows: the implementation's own, or else the registration's. */
  implementationStepRow: string
  opacity: number
  /** How far the row's step has gone, 0 to 1. */
  local: number
  /** How visible the resolved note is on the row. */
  resolved: number
  pattern: LifetimePattern
}

/** The widest lifetime label a row shows in either revision: its pill keeps room for it. */
function widestLifetime(row: RegistrationRow): string {
  const labels = [row.before, row.after].flatMap(entry => (entry ? [entryLifetime(entry)] : []))
  return labels.reduce((most, label) => (label.length > most.length ? label : most), '')
}

/** A unit's listing in the transition, when either revision registers it more than once; `footer` is the status band's height. */
export function transitionListing(
  before: DiUnit | undefined,
  after: DiUnit | undefined,
  footer: number,
  changeOf: (id: string) => RowChange | undefined = () => undefined,
): DiTransitionListing | undefined {
  const unit = after ?? before
  if (!unit || !listsRegistrations(before, after)) return undefined
  const rows = registrationRows(before, after)
  const layout = registrationsText({
    service: unit.service ?? unit.implementation,
    serviceBefore: before?.service,
    note: listingNote(unit),
    noteBefore: before ? listingNote(before) : undefined,
    collection: collectionNotes(before, after),
    revisions: 'alternate',
    rows: rows.map(row => ({
      key: row.key,
      name: row.entry.implementation,
      nameBefore: nameBefore(row),
      lifetime: [{text: widestLifetime(row), code: !!row.entry.scope}],
      resolved: row.before?.resolved === true || row.after?.resolved === true,
      // A card one revision alone has marks no row: it is added or removed whole.
      status: before && after ? rowChangeParts(row, implementationChange(row, changeOf)) : [],
    })),
    footer,
  })
  return {
    rows: rows.flatMap((row, index) => {
      const text = layout.rows[index]
      return text ? [{row, text, implementation: implementationChange(row, changeOf)}] : []
    }),
    layout,
  }
}

/** The implementation's row, when a step changes it: its emphasis follows that step, not the registration's. */
function implementationStep(entry: DiRegistration, stepOf: (id: string) => ScheduledStep | undefined): string | undefined {
  const id = entry.implementationId
  return id && stepOf(id) ? id : undefined
}

/** How visible a listing card's row is: whole in both revisions, else fading with its step; whole on a one-sided card. */
function rowFade(row: RegistrationRow, both: boolean, local: number): number {
  if (!both || (row.before && row.after)) return 1
  return row.after ? local : 1 - local
}

/**
 * A listing card's rows at `progress`: each follows its registration's step (`stepOf`, by the registration's row ID),
 * else the unit's own (`unitWindow`, `unitRow`); the resolved note moves over the unit's step (`unitLocal`).
 */
export function rowFrames(
  listing: DiTransitionListing,
  both: boolean,
  progress: number,
  stepOf: (id: string) => ScheduledStep | undefined,
  unit: {window: Window; row: string; local: number},
): DiRowFrame[] {
  return listing.rows.map(({row, text, implementation}) => {
    // A removed row follows the step that takes its registration, any other the one that brings or changes it.
    const side = row.status === 'removed' && row.before ? row.before : row.entry
    const step = stepOf(side.id)
    const local = smoothstep(stepProgress(step ?? unit.window, progress))
    const entry = crossfaded(row, local) ?? row.entry
    // The name follows the implementation's own step, as its emphasis does, else the registration's.
    const named = implementationStep(side, stepOf)
    const nameLocal = named ? smoothstep(stepProgress(stepOf(named) ?? unit.window, progress)) : local
    const length = text.mark.bottom - text.mark.top
    const from = lifetimePattern((row.before ?? entry).lifetime, length),
      to = lifetimePattern((row.after ?? entry).lifetime, length)
    const resolvedBefore = row.before?.resolved ? 1 : 0,
      resolvedAfter = row.after?.resolved ? 1 : 0
    return {
      row,
      entry,
      // Only a row whose name differs between the revisions shows Before's.
      revision: text.names.before && !showsAfter(nameLocal) ? 'before' : 'after',
      text,
      implementation,
      status: both ? row.status : 'unchanged',
      stepRow: step ? side.id : unit.row,
      implementationStepRow: implementationStep(side, stepOf) ?? (step ? side.id : unit.row),
      opacity: rowFade(row, both, local),
      local: both && step ? local : 1,
      resolved: both ? resolvedBefore + (resolvedAfter - resolvedBefore) * unit.local : resolvedBefore + resolvedAfter,
      pattern: morphPattern(from, to, local),
    }
  })
}

/**
 * How far each row of the layout moves down so a taller listing card never overlaps the row below it: by the extra
 * height of the tallest listing card in each row above, as diff mode's cards do.
 */
export function listingOffsets(
  listings: ReadonlyMap<string, DiTransitionListing>,
  depthOf: (id: string) => number | undefined,
  rows: number,
  height: number,
): number[] {
  const extra: number[] = []
  for (const [id, {layout}] of listings) {
    const depth = depthOf(id)
    if (depth !== undefined) extra[depth] = Math.max(extra[depth] ?? 0, layout.height - height)
  }
  const offsets: number[] = []
  for (let depth = 0, below = 0; depth < rows; depth++) {
    offsets[depth] = below
    below += extra[depth] ?? 0
  }
  return offsets
}
