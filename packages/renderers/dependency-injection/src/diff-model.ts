import type {ChangeStatus, DependencyInjectionExtraction, Entity} from '@githubnext/projections-schemas'
import {sentenceCase, type EntityChange} from '@githubnext/projections-renderer-sdk/presentation'
import {compareIds, type ComparisonModel} from '@githubnext/projections-renderer-kit'
import {diMetrics, type DiCardText, type DiSpan} from './geometry.js'
import {diCardText, inlineChange} from './diff-text.js'
import {entryLifetime, facetNouns, lifetimeLabel, linkKind, unitFacets, type DiFacetChange, type DiLinkKind} from './facets.js'
import type {DiUnit} from './model.js'
import type {DiLinkFrame} from './transition.js'
import {diUnion, type DiUnion} from './union.js'
import {
  implementationChange,
  listsRegistrations,
  nameBefore,
  registrationRows,
  rowChangeParts,
  type RegistrationRow,
  type RowChange,
} from './registrations.js'
import {collectionNotes} from './collection.js'
import {listingNote, registrationsText, type RegistrationRowText, type RegistrationsText} from './registration-text.js'
import {foldCard, foldCount} from './fold-card.js'
import type {DiFold} from './modules.js'

/** `text` with its first letter capitalized, unless it starts with a name written in lowercase (see `sentenceCase`). */
export const capitalize = sentenceCase

/** A link a unit present in both revisions gained or lost, shown on its card. */
export interface DiDependencyChange {
  key: string
  /** Relationship row ID. */
  id: string
  change: 'added' | 'removed'
  kind: DiLinkKind
  /** The unit it points at, and that unit's shown name. */
  to: string
  name: string
}

export interface DiDiffUnit {
  id: string
  before?: DiUnit | undefined
  after?: DiUnit | undefined
  /** The version drawn: After when it exists, otherwise Before. */
  unit: DiUnit
  status: ChangeStatus
  renamed: boolean
  x: number
  /** The card's centre without its change lines: the top is `y - diMetrics.height / 2`, as in the transition. */
  y: number
  /** The card's full height: its body (taller when its text wraps), its change lines and its footer; a fold's one line. */
  height: number
  /** The card's width: every card's (`diMetrics.width`), or a fold's (`foldCard`). */
  width: number
  /** Whether its layer wraps into rows (see `DiPosition.wrapped`). */
  wrapped: boolean
  facets: DiFacetChange[]
  dependencies: DiDependencyChange[]
  /** The card's text, whole: names, labels and change lines on as many lines as they need (see `diCardText`). */
  text: DiCardText
  /** A card that lists its registrations (`listsRegistrations`): its rows, matched across revisions, and their layout. */
  listing?: DiListing | undefined
  /** What a one-registration card folds in that no part of its own draws, by the part that presents it (see `presentedParts`). */
  presents: DiPresented
}

/** The entities a diff card's registration and implementation parts present besides their own (`data-entity-aliases`). */
export interface DiPresented {
  registration: string[]
  implementation: string[]
}

/** The registrations a diff card lists, one row each (see `registrationRows`), laid out (`registrationsText`). */
export interface DiListing {
  /**
   * Each row: its registrations and change, its implementation's own change (a rename, on a row whose registration is
   * unchanged), its pill's text (its lifetime, or old → new when it changed) and its place.
   */
  rows: {row: RegistrationRow; implementation?: RowChange | undefined; lifetime: DiSpan[]; text: RegistrationRowText}[]
  layout: RegistrationsText
}

/**
 * A diff row's pill: its lifetime, or the old one struck through then the new one when its label changed. A row modified
 * otherwise (only the lifetime the registration asked for, say) shows its one label, never `Singleton → Singleton`.
 */
export function rowLifetime(row: RegistrationRow): DiSpan[] {
  const code = !!row.entry.scope
  const [was, now] = [row.before, row.after].map(entry => (entry ? entryLifetime(entry) : undefined))
  if (row.status === 'modified' && was !== undefined && now !== undefined && was !== now) return inlineChange(was, now, code)
  return [{text: entryLifetime(row.entry), code}]
}

/**
 * The listing of a unit whose revisions register it more than once: its rows, each pill's text, and the layout, the
 * resolved note on the row a single injection resolves in the revision drawn (After's, or Before's for a removed card).
 */
export function diListing(
  before: DiUnit | undefined,
  after: DiUnit | undefined,
  unit: DiUnit,
  dependencies: readonly {name: string}[] = [],
  changeOf: (id: string) => RowChange | undefined = () => undefined,
): DiListing {
  const rows = registrationRows(before, after).map(row => ({
    row,
    implementation: implementationChange(row, changeOf),
    lifetime: rowLifetime(row),
  }))
  const drawnSide = (row: RegistrationRow) => (after ? row.after : row.before)
  const layout = registrationsText({
    service: unit.service ?? unit.implementation,
    serviceBefore: before?.service,
    note: listingNote(unit),
    noteBefore: before ? listingNote(before) : undefined,
    collection: collectionNotes(before, after),
    revisions: 'stacked',
    rows: rows.map(({row, implementation, lifetime}) => ({
      key: row.key,
      name: row.entry.implementation,
      nameBefore: nameBefore(row),
      lifetime,
      resolved: drawnSide(row)?.resolved === true,
      status: rowChangeParts(row, implementation),
    })),
    dependencies,
    footer: diMetrics.footer,
  })
  return {rows: zipRows(rows, layout.rows), layout}
}

/** Each item with its laid-out row, which `registrationsText` returns in the same order. */
export function zipRows<T>(items: readonly T[], texts: readonly RegistrationRowText[]): (T & {text: RegistrationRowText})[] {
  return items.flatMap((item, index) => {
    const text = texts[index]
    return text ? [{...item, text}] : []
  })
}

export interface DiDiff {
  /** The units drawn (`diCap`). */
  units: DiDiffUnit[]
  /** How many units both revisions have, drawn or not. */
  total: number
  /** How many changed units are left out (`diCap`). */
  changesLeftOut: number
  /** How many units the cards drawn stand for, a folded module's card all of its units (`DiUnion.represented`). */
  represented: number
  /** Each folded module's card, by its ID, and each open module's units drawn (`foldModules`). */
  folds: DiUnion['folds']
  groups: DiUnion['groups']
  links: DiLinkFrame[]
  runtimeResolution: boolean
  aliases: boolean
  /** The comparison's entity row with this ID, for a part's own change. */
  row: (id: string) => EntityChange<Entity> | undefined
}

/** What a card presents when its parts draw everything it folds in. */
const presentsNothing: DiPresented = {registration: [], implementation: []}

/**
 * The entities either revision folds into a one-registration card that none of its parts draws, so the card still
 * presents them: a .NET implementation the registration no longer names (each is an entity of its own there), or a
 * registration only the other revision has. A registration is presented by the registration part, when the card has
 * one, and the rest by the implementation part, which every card has.
 */
export function presentedParts(
  card: {unit: DiUnit; before?: DiUnit | undefined; after?: DiUnit | undefined},
  kindOf: (id: string) => string | undefined,
): DiPresented {
  const {unit} = card
  const drawn = new Set([unit.id, unit.serviceId, unit.registrationId, unit.implementationId])
  const presented: DiPresented = {registration: [], implementation: []}
  for (const id of new Set([...(card.before?.parts ?? []), ...(card.after?.parts ?? [])])) {
    if (drawn.has(id)) continue
    presented[kindOf(id) === 'registration' && unit.registrationId ? 'registration' : 'implementation'].push(id)
  }
  return presented
}

/**
 * Diff mode: both revisions at once, in the transition's own composition
 * (the same union layout), every unit and link drawn once with its change.
 * A unit in both revisions lists what differs about it (`unitFacets`) and,
 * when it gained or lost links, which. Text is never cut short: long names
 * and values wrap (`diCardText`). Wrapped text and change lines make a card
 * taller, and each layer below moves down by its tallest card's extra height
 * so nothing overlaps. A rewired link is drawn twice: its old route removed, its new
 * one added.
 */
export function createDiDiff(
  model: ComparisonModel<DependencyInjectionExtraction>,
  /** The folded modules the person opened, by their cards' IDs (`foldModules`). */
  open: ReadonlySet<string> = new Set(),
): DiDiff {
  const union = diUnion(model, undefined, undefined, open)
  const {before, after, ids, total, changesLeftOut, positions, statuses, links, oneSided, entityRows} = union
  // The links one revision alone has, by the unit they leave: what each card lists it gained or lost.
  const rewired = new Map<string, typeof oneSided>()
  for (const item of oneSided) rewired.set(item.link.from, [...(rewired.get(item.link.from) ?? []), item])
  const shownName = (id: string) => {
    const unit = (after.get(id) ?? before.get(id))!
    return unit.contract ?? unit.implementation
  }
  const units = ids.map((id): Omit<DiDiffUnit, 'x' | 'y' | 'wrapped'> => {
    const a = before.get(id),
      b = after.get(id)
    const {status, renamed} = statuses.get(id)!
    const facets = a && b ? unitFacets(a, b) : []
    const dependencies =
      a && b
        ? (rewired.get(id) ?? [])
            .map((item): DiDependencyChange => ({
              key: item.key,
              id: item.link.id,
              change: item.side === 'before' ? 'removed' : 'added',
              kind: linkKind(item.link),
              to: item.link.to,
              name: shownName(item.link.to),
            }))
            .toSorted((x, y) =>
              x.change === y.change ? compareIds(x.name, y.name) || compareIds(x.key, y.key) : x.change === 'removed' ? -1 : 1,
            )
        : []
    const unit = (b ?? a)!
    const lifetimeFacet = facets.find(facet => facet.facet === 'lifetime')
    const implementationFacet = facets.find(facet => facet.facet === 'implementation')
    const text = diCardText({
      contract: unit.contract,
      implementation: unit.implementation,
      implementationBefore: implementationFacet?.before,
      lifetime: {before: lifetimeFacet?.before, after: lifetimeLabel(unit), code: !!unit.scope},
      note: listingNote(unit),
      // The lifetime and the implementation show their change in place; the other facets are listed under them.
      facets: facets
        .filter(facet => facet !== lifetimeFacet && facet !== implementationFacet)
        .map(facet => ({...facet, key: capitalize(facetNouns[facet.facet][0])})),
      dependencies,
    })
    const listing = listsRegistrations(a, b) ? diListing(a, b, unit, dependencies, part => entityRows.get(part)) : undefined
    // A listing card draws a row for each registration and its implementation, so it presents nothing else.
    const presents = listing
      ? presentsNothing
      : presentedParts({unit, before: a, after: b}, part => {
          const row = entityRows.get(part)
          return (row?.after ?? row?.before)?.kind
        })
    return {
      id,
      before: a,
      after: b,
      unit,
      status,
      renamed,
      facets,
      dependencies,
      text,
      listing,
      presents,
      ...foldSize(union.folds.get(id), listing?.layout.height ?? text.height),
    }
  })
  // Each layer moves down by the extra height of the tallest card above it.
  const extra: number[] = []
  for (const unit of units) {
    const depth = positions.get(unit.id)!.depth
    extra[depth] = Math.max(extra[depth] ?? 0, unit.height - diMetrics.height)
  }
  const offsets: number[] = []
  for (let depth = 0, below = 0; depth < extra.length; depth++) {
    offsets[depth] = below
    below += extra[depth] ?? 0
  }
  const placed = units.map((unit): DiDiffUnit => {
    const position = positions.get(unit.id)!
    return {...unit, x: position.x, y: position.y + (offsets[position.depth] ?? 0), wrapped: position.wrapped}
  })
  const byId = new Map(placed.map(unit => [unit.id, unit]))
  const frames = links.flatMap(({key, link, status}): DiLinkFrame[] => {
    const from = byId.get(link.from),
      to = byId.get(link.to)
    if (!from || !to) return []
    return [
      {
        id: link.id,
        key,
        fromId: link.from,
        toId: link.to,
        from: {x: from.x, y: from.y - diMetrics.height / 2 + from.height},
        to: {x: to.x, y: to.y - diMetrics.height / 2},
        status,
        opacity: 1,
        parameter: link.parameter,
        collection: link.collection,
        optional: link.optional,
        resolution: link.resolution,
        alias: link.alias,
      },
    ]
  })
  return {
    units: placed,
    total,
    changesLeftOut,
    represented: union.represented,
    folds: union.folds,
    groups: union.groups,
    links: frames,
    runtimeResolution: frames.some(link => link.resolution),
    aliases: frames.some(link => link.alias),
    row: id => entityRows.get(id),
  }
}

/** A card's size: a fold's one line (`foldCard`), or every card's width and `height`. */
function foldSize(fold: DiFold | undefined, height: number): {width: number; height: number} {
  if (!fold) return {width: diMetrics.width, height}
  const {width, height: line} = foldCard(foldCount(fold.registrations))
  return {width, height: line}
}

/** Each card's box as diff mode draws and routes it: top-anchored where its row starts, as wide and tall as it is. */
export function diffCardBoxes(diff: Pick<DiDiff, 'units'>): Map<string, {x: number; y: number; width: number; height: number}> {
  return new Map(
    diff.units.map(unit => [
      unit.id,
      {x: unit.x - unit.width / 2, y: unit.y - diMetrics.height / 2, width: unit.width, height: unit.height},
    ]),
  )
}
