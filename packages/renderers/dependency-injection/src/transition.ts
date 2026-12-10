import type {ChangeStatus, DependencyInjectionExtraction} from '@githubnext/projections-schemas'
import {smoothstep, stepProgress, unscheduledWindow, type ComparisonModel, type ScheduledStep} from '@githubnext/projections-renderer-kit'
import {endSnap} from './constants.js'
import {diMetrics} from './geometry.js'
import {lifetimePattern, markSpan, morphPattern, type LifetimePattern} from './lifetime-mark.js'
import type {DiUnit, Lifetime} from './model.js'
import {diUnion, type DiUnion} from './union.js'
import {crossfaded} from '@githubnext/projections-renderer-sdk/crossover'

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
  /** Whether either revision resolves a service at run time rather than by constructor injection. */
  runtimeResolution: boolean
  /** Whether either revision has an alias registration. */
  aliases: boolean
  /** The row whose comparison step a unit follows, for step-scoped emphasis. */
  stepRow: (id: string) => string
  /** The row whose comparison step a drawn link (by its key) follows, for step-scoped emphasis (see `linkRow`). */
  linkStepRow: (key: string) => string
  /** Every card's height (see `diCardHeight`). */
  height: number
  /** How far a unit's own step has gone at `progress`, 0 to 1, eased: what moves it, wherever its step is. */
  stepLocal: (id: string, progress: number) => number
  /** How far a unit's step's motion has gone at `progress`, 0 to 1, before easing and before `motion` maps it. */
  stepMotion: (id: string, progress: number) => number
}

/**
 * The row whose step each unit follows (`unitPart`: the part whose step brings, takes or changes it, whose emphasis it
 * follows too) and each drawn link part follows (`linkRow`), given when each scheduled row's step comes (`when`: its
 * time, or its place in the order; a row it leaves out is unscheduled). A unit arrives in the earliest step that changes
 * one of its parts, and leaves or changes in the latest. A link part that a revision alone draws (a removed or added
 * relationship, or a rewired one's old or new route) goes with the step that takes it away or brings it: the first of
 * its own and its leaving cards' steps, or the last of its own and its arriving cards'. So it fades, and is emphasized,
 * with them.
 */
export function stepFollowers(
  composition: Pick<DiUnion, 'ids' | 'before' | 'after' | 'links'>,
  when: ReadonlyMap<string, number>,
): {unitPart: Map<string, string>; linkRow: Map<string, string>} {
  const {before, after, ids, links} = composition
  const byWhen = (a: string, b: string) => (when.get(a) ?? 0) - (when.get(b) ?? 0)
  const unitPart = new Map(
    ids.map(id => {
      const parts = [...new Set([id, ...(before.get(id)?.parts ?? []), ...(after.get(id)?.parts ?? [])])]
        .filter(part => when.has(part))
        .toSorted(byWhen)
      return [id, (before.has(id) ? parts.at(-1) : parts[0]) ?? id] as const
    }),
  )
  const linkRow = new Map(
    links.map(item => {
      if (item.side === 'both') return [item.key, item.link.id] as const
      const ends = [item.link.from, item.link.to]
        .filter(id => (item.side === 'before' ? !after.has(id) : !before.has(id)))
        .map(id => unitPart.get(id) ?? id)
      const rows = [item.link.id, ...ends].filter(id => when.has(id)).toSorted(byWhen)
      return [item.key, (item.side === 'before' ? rows[0] : rows.at(-1)) ?? item.link.id] as const
    }),
  )
  return {unitPart, linkRow}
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
  /** The composition, when the caller has it already (`diUnion` for these cards). */
  composition: DiUnion = diUnion(model, height),
  /**
   * How far a unit has moved, given the row whose step it follows and how far that step's motion has gone, before
   * easing: all of the way by default. The lifetime bands move a captive beat's cards over the first part of it.
   */
  motion: (row: string, local: number) => number = (_row, local) => local,
): DiTransition {
  const {before: beforeUnits, after: afterUnits, ids, total, changesLeftOut, positions, statuses, links: union} = composition
  const stepOf = new Map<string, ScheduledStep>()
  for (const step of schedule) for (const id of [...step.entities, ...step.relationships]) stepOf.set(id, step)
  const {unitPart, linkRow} = stepFollowers(composition, new Map([...stepOf].map(([id, step]) => [id, step.time])))
  const unitWindow = new Map(ids.map(id => [id, stepOf.get(unitPart.get(id)!) ?? unscheduledWindow] as const))
  const drawn = union.map(item => ({...item, window: stepOf.get(linkRow.get(item.key)!) ?? unscheduledWindow}))
  const frame = (progress: number): DiFrame => {
    const units = ids
      .map((id): DiUnitFrame => {
        const a = beforeUnits.get(id)
        const b = afterUnits.get(id)
        const local = smoothstep(motion(unitPart.get(id)!, stepProgress(unitWindow.get(id)!, progress)))
        const unit = crossfaded({before: a, after: b}, local)!
        const position = positions.get(id)!
        const {status, renamed} = statuses.get(id)!
        return {
          id,
          before: a,
          after: b,
          unit,
          status,
          renamed,
          x: position.x,
          y: position.y,
          opacity: a ? (b ? 1 : 1 - local) : local,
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
          from: {x: from.x, y: from.y + height / 2},
          to: {x: to.x, y: to.y - height / 2},
          status,
          // A relationship never outlives, or precedes, either of its cards, and one leaving with its card fades once, with it.
          opacity: Math.min(side === 'both' ? 1 : side === 'before' ? 1 - local : local, from.opacity, to.opacity),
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
    stepLocal: (id: string, progress: number) =>
      smoothstep(motion(unitPart.get(id) ?? id, stepProgress(unitWindow.get(id) ?? unscheduledWindow, progress))),
    stepMotion: (id: string, progress: number) => stepProgress(unitWindow.get(id) ?? unscheduledWindow, progress),
    linkStepRow: (key: string) => linkRow.get(key) ?? key,
    height,
    endpoints: {units: [...start.units, ...end.units], links: [...endpointLinks.values()]},
    drawn: ids.length,
    total,
    changesLeftOut,
    runtimeResolution: [...endpointLinks.values()].some(link => link.resolution),
    aliases: [...endpointLinks.values()].some(link => link.alias),
  })
}

/** The lifetime mark's pattern between two lifetimes, `local` of the way from `from` to `to`; exactly either at the ends. */
function markPattern(from: Lifetime, to: Lifetime, local: number): LifetimePattern {
  const length = markSpan.bottom - markSpan.top
  return morphPattern(lifetimePattern(from, length), lifetimePattern(to, length), from === to ? 0 : local)
}
