import type {ChangeStatus, DependencyInjectionExtraction} from '@githubnext/projections-schemas'
import {
  smoothstep,
  stepProgress,
  stepWindows,
  unscheduledWindow,
  type ComparisonModel,
  type ScheduledStep,
  type StepWindows,
} from '@githubnext/projections-renderer-kit'
import {endSnap} from './constants.js'
import {diCardHeight, diMetrics} from './geometry.js'
import {lifetimePattern, markSpan, morphPattern, type LifetimePattern} from './lifetime-mark.js'
import type {DiUnit, Lifetime} from './model.js'
import {diUnion, type DiUnion} from './union.js'
import type {RegistrationsText} from './registration-text.js'
import {listingOffsets, rowFrames, transitionListing, type DiRowFrame} from './listing-transition.js'
import {foldCard, foldCount} from './fold-card.js'
import {crossfaded} from '@githubnext/projections-renderer-sdk/crossover'

/**
 * How present something is at this local progress, from the revisions it is in: in both, wholly; only in the earlier,
 * fading out; only in the later (or neither), fading in.
 */
export function presenceOpacity(inBefore: boolean, inAfter: boolean, local: number): number {
  if (inBefore && inAfter) return 1
  if (inBefore) return 1 - local
  return local
}

/** A crossfade's progress, settled exactly at 0 or 1 when rounding leaves it within `endSnap` of that end. */
export function snapToEnds(progress: number): number {
  if (progress < endSnap) return 0
  if (progress > 1 - endSnap) return 1
  return progress
}

export interface DiUnitFrame {
  id: string
  before?: DiUnit | undefined
  after?: DiUnit | undefined
  unit: DiUnit
  status: ChangeStatus
  renamed: boolean
  x: number
  y: number
  opacity: number
  /** How far the unit's own step has gone, 0 to 1: a changed lifetime or implementation crossfades over it. */
  local: number
  lifetime: Lifetime
  /** The lifetime mark's blocks, morphing from Before's lifetime to After's over the unit's step (`lifetimePattern`). */
  pattern: LifetimePattern
  /**
   * The card's height: the transition's (`DiTransition.height`), taller for a card that lists registrations, or a fold's
   * one line (`foldCard`).
   */
  height: number
  /** The card's width: every card's (`diMetrics.width`), or a fold's (`foldCard`). */
  width: number
  /** A card that lists its registrations (`listsRegistrations`): its layout and each row as it is now. */
  listing?: {layout: RegistrationsText; rows: DiRowFrame[]} | undefined
}

export interface DiLinkFrame {
  /** Relationship row ID, for selection. */
  id: string
  key: string
  from: {x: number; y: number}
  to: {x: number; y: number}
  status: ChangeStatus
  opacity: number
  parameter?: string | undefined
  collection: boolean
  optional: boolean
  resolution: boolean
  alias: boolean
  fromId: string
  toId: string
}

export interface DiFrame {
  units: DiUnitFrame[]
  links: DiLinkFrame[]
}

export interface DiTransition {
  (progress: number): DiFrame
  /** Every unit and link either endpoint shows, for stable framing and ports. */
  endpoints: {units: DiUnitFrame[]; links: DiLinkFrame[]}
  /** How many units the transition draws, of both revisions (`diCap`). */
  drawn: number
  /** How many units both revisions have, drawn or not. */
  total: number
  /** How many changed units are left out (`diCap`). */
  changesLeftOut: number
  /** Each folded module's card, by its ID, and each open module's units drawn (`foldModules`). */
  folds: DiUnion['folds']
  groups: DiUnion['groups']
  /** Whether either revision resolves a service at run time rather than by constructor injection. */
  runtimeResolution: boolean
  /** Whether either revision has an alias registration. */
  aliases: boolean
  /** The row whose comparison step a unit follows, for step-scoped emphasis. */
  stepRow: (id: string) => string
  /** The row whose comparison step a drawn link (by its key) follows, for step-scoped emphasis (see `linkRow`). */
  linkStepRow: (key: string) => string
  /** A one-registration card's height (see `diCardHeight`); a card that lists registrations is taller (`DiUnitFrame.height`). */
  height: number
}

/**
 * Units and links follow the comparison's steps: a unit arrives in the
 * earliest step that changes one of its parts, leaves in the latest, and an
 * existing unit's lifetime mark morphs, and its text crossfades, in the latest step that changes it;
 * a relationship fades in, out or across in its own step, except that a rewired relationship's old route leaves with
 * the first of its step and its leaving cards' and its new route arrives with the last of its step and its arriving
 * cards' (it never outlives, or precedes, them). Each moves only
 * inside its step's window, so the kit's holds keep everything still between
 * steps. Both revisions reserve positions in one composition, so nothing
 * moves and arriving units fade into their slots. Identity comes only from
 * the comparison: every entity and relationship ID is replaced by the
 * presented row that shows it, and links are relationship rows.
 */
export function createDiTransition(
  model: ComparisonModel<DependencyInjectionExtraction>,
  schedule: readonly ScheduledStep[] = [],
  /** Every card's height: a comparison's reserves the status footer (see `diCardHeight`). */
  height: number = diMetrics.height,
  /** The folded modules the person opened, by their cards' IDs (`foldModules`). */
  open: ReadonlySet<string> = new Set(),
): DiTransition {
  const composed = diUnion(model, height, undefined, open)
  const {before: beforeUnits, after: afterUnits, ids, total, changesLeftOut, positions, statuses, links: union, entityRows} = composed
  const stepOf = new Map<string, ScheduledStep>()
  for (const step of schedule) for (const id of [...step.entities, ...step.relationships]) stepOf.set(id, step)
  // The part whose step brings, takes or changes each unit (its emphasis follows the same step).
  const unitPart = new Map(
    ids.map(id => {
      const parts = [...new Set([id, ...(beforeUnits.get(id)?.parts ?? []), ...(afterUnits.get(id)?.parts ?? [])])]
        .filter(part => stepOf.has(part))
        .toSorted((a, b) => stepOf.get(a)!.time - stepOf.get(b)!.time)
      return [id, (beforeUnits.has(id) ? parts.at(-1) : parts[0]) ?? id] as const
    }),
  )
  const unitWindow = new Map(ids.map(id => [id, stepOf.get(unitPart.get(id)!) ?? unscheduledWindow] as const))
  // A link part that a revision alone draws (a removed or added relationship, or a rewired one's old or new route)
  // goes with the step that takes it away or brings it: the first of its own and its leaving cards' steps, or the
  // last of its own and its arriving cards'. So it fades, and is emphasized, with them.
  const linkRow = new Map(
    union.map(item => {
      if (item.side === 'both') return [item.key, item.link.id] as const
      const ends = [item.link.from, item.link.to]
        .filter(id => (item.side === 'before' ? !afterUnits.has(id) : !beforeUnits.has(id)))
        .map(id => unitPart.get(id) ?? id)
      const rows = [item.link.id, ...ends].filter(id => stepOf.has(id)).toSorted((a, b) => stepOf.get(a)!.time - stepOf.get(b)!.time)
      return [item.key, (item.side === 'before' ? rows[0] : rows.at(-1)) ?? item.link.id] as const
    }),
  )
  const drawn = union.map(item => ({...item, window: stepOf.get(linkRow.get(item.key)!) ?? unscheduledWindow}))
  // Each step's windows (the kit's `stepWindows`), by the rows it changes: a listing's rows make room, fade and move in them.
  const windowsOf = new Map<string, StepWindows>()
  for (const step of schedule) {
    const windows = stepWindows(step, entityRows)
    for (const row of [...step.entities, ...step.relationships]) windowsOf.set(row, windows)
  }
  // Cards that list registrations: their places and layout, as tall as they ever pack, so a card never resizes.
  const footer = height - diCardHeight(false)
  const listings = new Map(
    ids.flatMap(id => {
      const listing = transitionListing(
        beforeUnits.get(id),
        afterUnits.get(id),
        footer,
        {windowsOf: row => (row === undefined ? undefined : windowsOf.get(row)), fallback: unitWindow.get(id) ?? unscheduledWindow},
        row => entityRows.get(row),
      )
      return listing ? [[id, listing] as const] : []
    }),
  )
  const layers = Math.max(0, ...[...positions.values()].map(position => position.depth + 1))
  const offsets = listingOffsets(listings, id => positions.get(id)?.depth, layers, height)
  const frame = (progress: number): DiFrame => {
    const units = ids
      .map((id): DiUnitFrame => {
        const a = beforeUnits.get(id)
        const b = afterUnits.get(id)
        const local = smoothstep(stepProgress(unitWindow.get(id)!, progress))
        const unit = crossfaded({before: a, after: b}, local)!
        const position = positions.get(id)!
        const {status, renamed} = statuses.get(id)!
        const listing = listings.get(id)
        const fold = composed.folds.get(id)
        const size = fold && foldCard(foldCount(fold.registrations))
        return {
          id,
          before: a,
          after: b,
          unit,
          status,
          renamed,
          x: position.x,
          y: position.y + (offsets[position.depth] ?? 0),
          height: size?.height ?? listing?.layout.height ?? height,
          width: size?.width ?? diMetrics.width,
          listing: listing
            ? {
                layout: listing.layout,
                rows: rowFrames(listing, !!a && !!b, progress, row => stepOf.get(row), {
                  window: unitWindow.get(id) ?? unscheduledWindow,
                  row: unitPart.get(id) ?? id,
                }),
              }
            : undefined,
          opacity: presenceOpacity(!!a, !!b, local),
          // Only a unit in both revisions that a step changes crossfades; it is settled exactly outside its window.
          local: a && b && stepOf.has(unitPart.get(id)!) ? snapToEnds(local) : 1,
          lifetime: unit.lifetime,
          pattern: markPattern(a?.lifetime ?? unit.lifetime, b?.lifetime ?? unit.lifetime, local),
        }
      })
      .filter(unit => unit.opacity > 0)
    const placed = new Map(units.map(unit => [unit.id, unit]))
    const links = drawn
      .map(({key, link, side, status, window}): DiLinkFrame | undefined => {
        const from = placed.get(link.from)
        const to = placed.get(link.to)
        if (!from || !to) return undefined
        const local = smoothstep(stepProgress(window, progress))
        return {
          id: link.id,
          key,
          fromId: link.from,
          toId: link.to,
          from: {x: from.x, y: from.y - height / 2 + from.height},
          to: {x: to.x, y: to.y - height / 2},
          status,
          // A relationship never outlives, or precedes, either of its cards, and one leaving with its card fades once, with it.
          opacity: Math.min(presenceOpacity(side !== 'after', side !== 'before', local), from.opacity, to.opacity),
          parameter: link.parameter,
          collection: link.collection,
          optional: link.optional,
          resolution: link.resolution,
          alias: link.alias,
        }
      })
      .filter((link): link is DiLinkFrame => !!link && link.opacity > 0)
    return {units, links}
  }
  const start = frame(0),
    end = frame(1)
  const endpointLinks = new Map([...start.links, ...end.links].map(link => [link.key, link]))
  return Object.assign(frame, {
    stepRow: (id: string) => unitPart.get(id) ?? id,
    linkStepRow: (key: string) => linkRow.get(key) ?? key,
    height,
    endpoints: {units: [...start.units, ...end.units], links: [...endpointLinks.values()]},
    drawn: composed.represented,
    total,
    changesLeftOut,
    folds: composed.folds,
    groups: composed.groups,
    runtimeResolution: [...endpointLinks.values()].some(link => link.resolution),
    aliases: [...endpointLinks.values()].some(link => link.alias),
  })
}

/** The lifetime mark's pattern between two lifetimes, `local` of the way from `from` to `to`; exactly either at the ends. */
function markPattern(from: Lifetime, to: Lifetime, local: number): LifetimePattern {
  const length = markSpan.bottom - markSpan.top
  return morphPattern(lifetimePattern(from, length), lifetimePattern(to, length), from === to ? 0 : local)
}
