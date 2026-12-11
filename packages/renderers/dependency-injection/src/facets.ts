import type {DiLink, DiRegistration, DiUnit, Lifetime} from './model.js'
import {listsRegistrations, matchRegistrations} from './registrations.js'

export const lifetimeNames: Record<Lifetime, string> = {
  singleton: 'Singleton',
  scoped: 'Scoped',
  transient: 'Transient',
  unknown: 'Unregistered',
}

/** The lifetime as a human label (`Singleton`), or the container's own scope name exactly as the data has it (`request`). */
export function lifetimeLabel(unit: DiUnit): string {
  return unit.scope ?? lifetimeNames[unit.lifetime]
}

/** A registration's lifetime as its row shows it: the container's own scope name, or the lifetime's. */
export const entryLifetime = (entry: DiRegistration): string => entry.scope ?? lifetimeNames[entry.lifetime]

/**
 * What a diff card says changed about a unit present in both revisions, each named after the data it comes from. A
 * registration added or removed is a row of its own on a card that lists registrations (`listsRegistrations`), so it
 * is no facet: the summary bar counts registrations.
 */
export type DiFacet = 'service' | 'implementation' | 'lifetime'

/** Each facet's noun, singular and plural: the entity kinds and `data` fields it is drawn from. */
export const facetNouns: Record<DiFacet, [string, string]> = {
  service: ['service type', 'service types'],
  implementation: ['implementation', 'implementations'],
  lifetime: ['lifetime', 'lifetimes'],
}

export interface DiFacetChange {
  facet: DiFacet
  before: string
  after: string
  /** Whether the values are code identifiers (type names), drawn in the monospace font. */
  identifier: boolean
}

/**
 * What differs between two versions of a unit, as the card shows it. A card that lists registrations
 * (`listsRegistrations`) compares them row by row (`matchRegistrations`): an implementation or lifetime changed is one
 * of a registration in both revisions, and a registration added or removed changes no facet, so appending one never
 * reads as swapping the implementation or changing the lifetime the last registration had.
 */
export function unitFacets(before: DiUnit, after: DiUnit): DiFacetChange[] {
  const facets: DiFacetChange[] = []
  const compare = (facet: DiFacet, a: string | undefined, b: string | undefined, identifier: boolean) => {
    if (a !== undefined && b !== undefined && a !== b) facets.push({facet, before: a, after: b, identifier})
  }
  compare('service', before.contract, after.contract, true)
  if (listsRegistrations(before, after)) {
    for (const row of matchRegistrations(before.entries, after.entries)) {
      if (row.status === 'modified' && row.before && row.after) {
        compare('implementation', row.before.implementation, row.after.implementation, true)
        compare('lifetime', entryLifetime(row.before), entryLifetime(row.after), false)
      }
    }
    return facets
  }
  compare('implementation', before.implementation, after.implementation, true)
  compare('lifetime', lifetimeLabel(before), lifetimeLabel(after), false)
  return facets
}

/** The kind of link, as the legend and summary name it. */
export type DiLinkKind = 'dependency' | 'runtime resolution' | 'alias'
export function linkKind(link: Pick<DiLink, 'alias' | 'resolution'>): DiLinkKind {
  if (link.alias) return 'alias'
  if (link.resolution) return 'runtime resolution'
  return 'dependency'
}
