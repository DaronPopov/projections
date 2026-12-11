import type {ChangeStatus, DependencyInjectionExtraction, Entity} from '@githubnext/projections-schemas'
import type {EntityChange} from '@githubnext/projections-renderer-sdk/presentation'
import {compareIds, type ComparisonModel, type ScheduledStep} from '@githubnext/projections-renderer-kit'
import {diCap} from './cap.js'
import {diUnitLimit} from './constants.js'
import {layoutDiModel, type DiPosition} from './layout.js'
import {buildDiModel, type DiLink, type DiModel, type DiUnit} from './model.js'

/** What a unit shows of its own parts. The note is left out: it can depend on which other cards a revision has. */
function signature(unit: DiUnit): string {
  return [
    unit.contract ?? '',
    unit.implementation,
    unit.lifetime,
    unit.scope ?? '',
    unit.declaredLifetime ?? '',
    unit.aliasOf ?? '',
    unit.key ?? '',
    unit.registrations,
    ...unit.entries.map(entry => `${entry.implementation}:${entry.lifetime}:${entry.scope ?? ''}:${entry.declaredLifetime ?? ''}`),
  ].join('|')
}

export type Window = Pick<ScheduledStep, 'time' | 'radius'>

/** One drawn link of both revisions: one per relationship row and side, so a link is never matched by its endpoints. */
interface UnionLink {
  key: string
  link: DiLink
  side: 'before' | 'after' | 'both'
  /** How it is drawn: removed or added when one revision alone has it, else its relationship's change. */
  status: ChangeStatus
}

/**
 * Both revisions in one composition, keyed by the comparison's presented rows: every unit and link either revision
 * has, and each unit's status, before anything is capped or laid out. The summary's facts count from it, so they cover
 * the whole document whatever is drawn.
 */
export interface DiComposition {
  before: Map<string, DiUnit>
  after: Map<string, DiUnit>
  /** Every unit either revision has, by ID. */
  ids: string[]
  statuses: Map<string, {status: ChangeStatus; renamed: boolean}>
  /** Every link either revision has, one per relationship row and side. */
  links: UnionLink[]
  relationshipStatus: Map<string, ChangeStatus>
  entityRows: Map<string, EntityChange<Entity>>
  /** Both revisions' links as composed, for the layout's layers. */
  composed: DiLink[]
}

/**
 * Both revisions in one composition (`diComposition`), up to the cap (`diCap`),
 * laid out once so nothing overlaps or moves, and each unit's status. The
 * transition and diff mode both draw from it.
 */
export interface DiUnion {
  before: Map<string, DiUnit>
  after: Map<string, DiUnit>
  /** The units drawn (`diCap`): every unit either revision has, up to the limit. */
  ids: string[]
  /** How many units both revisions have, drawn or not. */
  total: number
  /** How many changed units are left out: none unless the changes alone are more than the limit (`diCap`). */
  changesLeftOut: number
  positions: Map<string, DiPosition>
  statuses: Map<string, {status: ChangeStatus; renamed: boolean}>
  /** The links drawn: those between the units drawn. */
  links: UnionLink[]
  /** Every link one revision alone has, drawn or not: what each card lists it gained or lost. */
  oneSided: UnionLink[]
  relationshipStatus: Map<string, ChangeStatus>
  entityRows: Map<string, EntityChange<Entity>>
}

/** Both revisions' units and links, every one of them, with each unit's status (see `DiComposition`). */
export function diComposition(model: ComparisonModel<DependencyInjectionExtraction>): DiComposition {
  const entityRows = new Map(model.entities.map(row => [row.id, row]))
  const relationshipRow = {before: new Map<string, string>(), after: new Map<string, string>()}
  for (const row of model.relationships) {
    if (row.before) relationshipRow.before.set(row.before.id, row.id)
    if (row.after) relationshipRow.after.set(row.after.id, row.id)
  }
  const relationshipStatus = new Map(
    model.relationships.map(row => [row.id, row.status === 'modified' ? ('modified' as const) : ('unchanged' as const)]),
  )
  const canonical = (side: 'before' | 'after', composed: DiModel): DiModel => {
    const entity = (id: string) => model.entityRow[side].get(id) ?? id
    const optional = (id: string | undefined) => (id === undefined ? undefined : entity(id))
    return {
      units: composed.units.map(unit => ({
        ...unit,
        id: entity(unit.id),
        serviceId: optional(unit.serviceId),
        registrationId: optional(unit.registrationId),
        implementationId: optional(unit.implementationId),
        entries: unit.entries.map(entry => ({
          ...entry,
          id: entity(entry.id),
          link: entry.link === undefined ? undefined : (relationshipRow[side].get(entry.link) ?? entry.link),
          implementationId: optional(entry.implementationId),
        })),
        parts: unit.parts.map(entity),
      })),
      links: composed.links.map(link => ({
        ...link,
        from: entity(link.from),
        to: entity(link.to),
        id: relationshipRow[side].get(link.id) ?? link.id,
      })),
    }
  }
  const beforeModel = canonical('before', buildDiModel(model.before))
  const afterModel = canonical('after', buildDiModel(model.after))
  const beforeUnits = new Map(beforeModel.units.map(unit => [unit.id, unit]))
  const afterUnits = new Map(afterModel.units.map(unit => [unit.id, unit]))
  const every = [...new Set([...beforeUnits.keys(), ...afterUnits.keys()])].toSorted(compareIds)

  function unitStatus(id: string, a: DiUnit | undefined, b: DiUnit | undefined): {status: ChangeStatus; renamed: boolean} {
    if (!a) return {status: 'added', renamed: false}
    if (!b) return {status: 'removed', renamed: false}
    const parts = [...new Set([id, ...a.parts, ...b.parts])].map(part => entityRows.get(part)).filter(row => row !== undefined)
    const changed = parts.some(row => row.status !== 'unchanged')
    const renamed = parts.some(row => row.renamed === true)
    return {status: changed || signature(a) !== signature(b) ? 'modified' : 'unchanged', renamed}
  }
  const statuses = new Map(every.map(id => [id, unitStatus(id, beforeUnits.get(id), afterUnits.get(id))]))

  // Duplicates a revision draws over each other (two folded implementations injecting the same
  // parameter) show once, as the row that sorts first.
  const visual = (link: DiLink) =>
    `${link.from}→${link.to}:${link.parameter ?? ''}:${link.alias ? 'alias' : link.resolution ? 'runtime' : 'constructor'}`
  const sideLinks = (links: DiLink[]) => {
    const kept = new Map<string, DiLink>()
    for (const link of links.toSorted((a, b) => compareIds(a.id, b.id))) if (!kept.has(visual(link))) kept.set(visual(link), link)
    return new Map([...kept.values()].map(link => [link.id, link]))
  }
  const beforeLinks = sideLinks(beforeModel.links),
    afterLinks = sideLinks(afterModel.links)
  const links = [...new Set([...beforeLinks.keys(), ...afterLinks.keys()])].toSorted(compareIds).flatMap((row): UnionLink[] => {
    const a = beforeLinks.get(row),
      b = afterLinks.get(row)
    if (a && a.from === b?.from && a.to === b.to) {
      return [{key: row, link: b, side: 'both', status: relationshipStatus.get(b.id) ?? 'unchanged'}]
    }
    return [
      ...(a ? [{key: b ? `${row}:before` : row, link: a, side: 'before', status: 'removed'} satisfies UnionLink] : []),
      ...(b ? [{key: a ? `${row}:after` : row, link: b, side: 'after', status: 'added'} satisfies UnionLink] : []),
    ]
  })
  return {
    before: beforeUnits,
    after: afterUnits,
    ids: every,
    statuses,
    links,
    relationshipStatus,
    entityRows,
    composed: [...beforeModel.links, ...afterModel.links],
  }
}

/**
 * The cards the cap counts as changes (`diCap`): a unit whose parts changed; one that gained or lost a dependency (the
 * source of an arrow one revision alone has); and both ends of an arrow both revisions have whose relationship changed
 * (a dependency that became optional or a collection), which changes neither card, so its arrow is drawn whenever no
 * change is left out.
 */
export function changedCards(
  ids: readonly string[],
  statuses: ReadonlyMap<string, {status: ChangeStatus}>,
  links: readonly UnionLink[],
): Set<string> {
  const changed = new Set(ids.filter(id => statuses.get(id)?.status !== 'unchanged'))
  for (const {side, status, link} of links) {
    if (side !== 'both') changed.add(link.from)
    else if (status !== 'unchanged') changed.add(link.from).add(link.to)
  }
  return changed
}

/** Both revisions' units and links, at most `limit` units of them (`diCap`), laid out once for cards `height` tall. */
export function diUnion(model: ComparisonModel<DependencyInjectionExtraction>, height?: number, limit: number = diUnitLimit): DiUnion {
  const composition = diComposition(model)
  const {before: beforeUnits, after: afterUnits, ids: every, statuses, links: everyLink, relationshipStatus, entityRows} = composition
  const oneSided = everyLink.filter(item => item.side !== 'both')
  const changed = changedCards(every, statuses, everyLink)
  const {ids, total, changesLeftOut} = diCap(
    every,
    changed,
    everyLink.map(({link}) => link),
    limit,
  )
  const drawn = new Set(ids)
  const links = everyLink.filter(({link}) => drawn.has(link.from) && drawn.has(link.to))
  // Laid out with room for the arrows drawn, each with its change, which decides the ports it leaves from.
  const positions = layoutDiModel(
    {
      units: ids.map(id => (afterUnits.get(id) ?? beforeUnits.get(id))!),
      links: composition.composed,
    },
    height,
    links.map(({key, link, status}) => ({key, from: link.from, to: link.to, status})),
  )
  return {
    before: beforeUnits,
    after: afterUnits,
    ids,
    total,
    changesLeftOut,
    positions,
    statuses,
    links,
    oneSided,
    relationshipStatus,
    entityRows,
  }
}
