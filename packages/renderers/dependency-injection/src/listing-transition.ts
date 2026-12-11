import type {ChangeStatus} from '@githubnext/projections-schemas'
import {moveEasing, smoothstep, stepProgress, type ScheduledStep} from '@githubnext/projections-renderer-kit'
import {registrationRowMetrics} from './constants.js'
import {diMetrics} from './geometry.js'
import {entryLifetime} from './facets.js'
import {lifetimePattern, morphPattern, type LifetimePattern} from './lifetime-mark.js'
import type {DiRegistration, DiUnit} from './model.js'
import {collectionNotes} from './collection.js'
import {listingNote, registrationsText, type RegistrationRowText, type RegistrationsText} from './registration-text.js'
import {
  cardSlots,
  implementationChange,
  listsRegistrations,
  nameBefore,
  rowChangeParts,
  type RegistrationRow,
  type RowChange,
  type SlotKind,
} from './registrations.js'
import type {Window} from './union.js'
import {resolvedWindow, slotOpacity, slotWindows, type WindowsOf} from './listing-windows.js'
import {crossfaded, showsAfter} from '@githubnext/projections-renderer-sdk/crossover'

/*
 * The transition's cards that list their registrations (`listsRegistrations`). The rows stand in the merged order of
 * both revisions (`registrationSlots`), and each place takes a share of its room at each moment (presence-weighted
 * packing), with the kit's step windows (`stepWindows`): a departing row fades out, then its room closes; an arriving
 * row's room opens, then it fades in; a row out of order (a reorder) fades out at its place in Before, the rooms of its
 * two places swap, and it fades in at its place in After, all over the step that changes its link to its service (its
 * `ordinal`, see `reorderShares`), so it never passes through the rows between. So a visible row never overlaps
 * another, whatever order a comparator gives the steps, and each endpoint packs its own revision's rows. An arriving row's room opens in the
 * earliest of its own step and the steps that move a row after it down (the links an insertion shifts), so it makes
 * room before it arrives; a departing row's closes in the latest. The card is as tall as the packing ever reaches, so
 * it never resizes while scrubbing. The resolved note moves with the row it moves to (`resolvedWindow`). Each row as it
 * is at a moment is a `DiRowFrame`.
 */

/** A place in a transition card: its row, its kind (see `SlotKind`), its laid-out text and the room it takes. */
export interface DiTransitionSlot {
  row: RegistrationRow
  kind: SlotKind
  /** Its place in the layout of every place (both revisions' rows, a moving row's two places included). */
  text: RegistrationRowText
  /** The room it takes when it is fully there. */
  room: number
  /** Where its room opens or closes (and a moving row moves), and where it fades; none for a place that stays. */
  size?: Window | undefined
  fade?: Window | undefined
  /** The implementation's own change (see `implementationChange`). */
  implementation?: RowChange | undefined
  /** Where its place in its revision (`position`, `count`) changes: a moving row's swap, else its link's move. */
  order?: Window | undefined
}

/** A transition card's places, in merged order, and its layout: as tall as the packing ever reaches. */
export interface DiTransitionListing {
  slots: DiTransitionSlot[]
  layout: RegistrationsText
  /** Where the resolved note moves from Before's resolved row to After's (see `resolvedWindow`). */
  resolved: Window
}

/**
 * A listing card's row at one moment: where it is drawn (`dy` from its place in the layout of every place), how
 * visible it is, the registration shown (Before's until its step is half done), a changed lifetime crossfading over
 * its step, and the resolved note moving to the row a single injection resolves (see `resolvedWindow`).
 */
export interface DiRowFrame {
  row: RegistrationRow
  /**
   * The registration shown: what it binds and its lifetime are After's once its own step is half done (`revision`);
   * its place (`position`, `count`) follows the reordering (`order`), and `resolved` the resolved note.
   */
  entry: DiRegistration
  /**
   * The revision whose implementation name shows: After's once the implementation's own step (a rename) is half done,
   * else once the registration's is.
   */
  revision: 'before' | 'after'
  /** The place whose layout it is drawn in: a moving row's old place until its rooms are half swapped, else its own. */
  text: RegistrationRowText
  /** How far down from `text`'s place the row is drawn now. */
  dy: number
  /** How visible the rule above it is: as much as the room above it, up to a rule's gap, so the top row has none. */
  rule: number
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

/** A place's share of its room at `progress`: a moving row's new place opens as its old one closes. */
function sizeAt(slot: Pick<DiTransitionSlot, 'kind' | 'size'>, progress: number): number {
  if (!slot.size) return 1
  const opened = moveEasing('restructure', stepProgress(slot.size, progress))
  return slot.kind === 'arrives' || slot.kind === 'moves-to' ? opened : 1 - opened
}

/** Each place's top at `progress`: the layout's split, then the rooms above it, each at its share. */
function packedTops(listing: DiTransitionListing, progress: number): number[] {
  let top = listing.layout.split
  return listing.slots.map(slot => {
    const at = top
    top += slot.room * sizeAt(slot, progress)
    return at
  })
}

/** A unit's listing in the transition, when either revision registers it more than once; `footer` is the status band's height. */
export function transitionListing(
  before: DiUnit | undefined,
  after: DiUnit | undefined,
  footer: number,
  timing: {windowsOf: WindowsOf; fallback: Window},
  changeOf: (id: string) => RowChange | undefined = () => undefined,
): DiTransitionListing | undefined {
  const unit = after ?? before
  if (!unit || !listsRegistrations(before, after)) return undefined
  const places = cardSlots(before, after)
  const layout = registrationsText({
    service: unit.service ?? unit.implementation,
    serviceBefore: before?.service,
    note: listingNote(unit),
    noteBefore: before ? listingNote(before) : undefined,
    collection: collectionNotes(before, after),
    revisions: 'alternate',
    rows: places.map(({row, kind}) => ({
      key: kind === 'moves-from' ? `${row.key}:from` : row.key,
      name: row.entry.implementation,
      nameBefore: nameBefore(row),
      lifetime: [{text: widestLifetime(row), code: !!row.entry.scope}],
      resolved: row.before?.resolved === true || row.after?.resolved === true,
      // A card one revision alone has marks no row: it is added or removed whole.
      status: before && after ? rowChangeParts(row, implementationChange(row, changeOf)) : [],
    })),
    footer,
  })
  // The steps that move a row in both revisions down (its link's, as an insertion above it shifts it), or up.
  const shifted = (direction: 1 | -1) =>
    places.flatMap(({row, kind}) => {
      const moved = row.before && row.after ? Math.sign(row.after.position - row.before.position) : 0
      const windows = kind === 'stays' && moved === direction ? timing.windowsOf(row.after?.link) : undefined
      return windows ? [windows] : []
    })
  // The steps that change any of the card's links (its reorder), for a row moved without its own link changing.
  const links = places.flatMap(({row}) => {
    const windows = row.before && row.after ? timing.windowsOf(row.after.link) : undefined
    return windows ? [windows] : []
  })
  const shifts = {down: shifted(1), up: shifted(-1), links}
  const slots = places.flatMap((slot, index): DiTransitionSlot[] => {
    const text = layout.rows[index]
    if (!text) return []
    const windows = slotWindows(slot, timing.windowsOf, shifts, timing.fallback)
    return [
      {
        ...slot,
        text,
        room: text.extent,
        ...windows,
        implementation: implementationChange(slot.row, changeOf),
        order: slot.kind === 'moves-to' ? windows.size : timing.windowsOf(slot.row.after?.link)?.move,
      },
    ]
  })
  const listing = {slots, layout, resolved: resolvedWindow(slots, timing.windowsOf, timing.fallback)}
  // As tall as the packing ever reaches: every place's room changes in move windows, where it is affine in the step's
  // easing, so the most is at a window's ends.
  const moments = [
    0,
    1,
    ...slots.flatMap(slot => (slot.size ? [slot.size.time - slot.size.radius, slot.size.time + slot.size.radius] : [])),
  ]
  const missing = (progress: number) => slots.reduce((sum, slot) => sum + slot.room * (1 - sizeAt(slot, progress)), 0)
  const tallest = Math.max(...moments.map(progress => layout.height - missing(progress)))
  return {...listing, layout: {...layout, height: Math.max(diMetrics.height, tallest)}}
}

/** The implementation's row, when a step changes it: its emphasis follows that step, not the registration's. */
function implementationStep(entry: DiRegistration, stepOf: (id: string) => ScheduledStep | undefined): string | undefined {
  const id = entry.implementationId
  return id && stepOf(id) ? id : undefined
}

/**
 * A listing card's rows at `progress`, one per place but a moving row's old one, packed (see the module comment).
 * Each row's registration follows its own step (`stepOf`), else the unit's (`unit.window`, `unit.row`); the resolved
 * note moves over `listing.resolved`.
 */
export function rowFrames(
  listing: DiTransitionListing,
  both: boolean,
  progress: number,
  stepOf: (id: string) => ScheduledStep | undefined,
  unit: {window: Window; row: string},
): DiRowFrame[] {
  const tops = packedTops(listing, progress)
  const from = new Map(
    listing.slots.flatMap((slot, index) => (slot.kind === 'moves-from' ? [[slot.row.key, {slot, top: tops[index] ?? 0}] as const] : [])),
  )
  const resolved = smoothstep(stepProgress(listing.resolved, progress))
  return listing.slots.flatMap((slot, index): DiRowFrame[] => {
    if (slot.kind === 'moves-from') return []
    const {row, text, implementation} = slot
    const side = row.status === 'removed' && row.before ? row.before : row.entry
    const step = stepOf(side.id)
    const local = smoothstep(stepProgress(step ?? unit.window, progress))
    const content = crossfaded(row, local) ?? row.entry
    // Its place and whether it is resolved follow the reordering and the note, not its own step (see `DiRowFrame.entry`).
    const ordered = smoothstep(stepProgress(slot.order ?? listing.resolved, progress))
    const placed = crossfaded(row, ordered) ?? content
    const last = crossfaded(row, resolved) ?? content
    const entry = {...content, position: placed.position, count: placed.count, resolved: last.resolved}
    // The name follows the implementation's own step, as its emphasis does, else the registration's.
    const named = implementationStep(side, stepOf)
    const nameLocal = named ? smoothstep(stepProgress(stepOf(named) ?? unit.window, progress)) : local
    const length = text.mark.bottom - text.mark.top
    const patterns = [
      lifetimePattern((row.before ?? entry).lifetime, length),
      lifetimePattern((row.after ?? entry).lifetime, length),
    ] as const
    const resolvedBefore = row.before?.resolved ? 1 : 0,
      resolvedAfter = row.after?.resolved ? 1 : 0
    // A moving row is at its old place, in its layout, until the rooms are half swapped, hidden by then (`reorderWindows`).
    const moving = from.get(row.key)
    const old = moving && !showsAfter(sizeAt(slot, progress)) ? moving : undefined
    const y = old ? old.top : (tops[index] ?? text.top)
    const drawnText = old ? old.slot.text : text
    return [
      {
        row,
        entry,
        // Only a row whose name differs between the revisions shows Before's.
        revision: drawnText.names.before && !showsAfter(nameLocal) ? 'before' : 'after',
        text: drawnText,
        dy: y - drawnText.top,
        rule: Math.min(1, Math.max(0, (y - listing.layout.split) / registrationRowMetrics.rule)),
        implementation,
        status: both ? row.status : 'unchanged',
        stepRow: step ? side.id : unit.row,
        implementationStepRow: implementationStep(side, stepOf) ?? (step ? side.id : unit.row),
        opacity: slotOpacity(slot, progress, moving?.slot),
        local: both && step ? local : 1,
        resolved: both ? resolvedBefore + (resolvedAfter - resolvedBefore) * resolved : resolvedBefore + resolvedAfter,
        pattern: morphPattern(patterns[0], patterns[1], local),
      },
    ]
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
