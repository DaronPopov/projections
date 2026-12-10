import type {DependencyInjectionExtraction} from '@githubnext/projections-schemas'
import {compareIds, type ComparisonModel, type IconName, type SummaryFactItem} from '@githubnext/projections-renderer-kit'
import {rendererLimits} from '@githubnext/projections-renderer-sdk/protocol'
import {facetNouns, unitFacets, type DiFacet} from './facets.js'
import {isCaptive} from './lifetime-bands.js'
import type {DiUnit} from './model.js'
import {diComposition} from './union.js'

const pluralOf = (noun: string) =>
  /[^aeiou]y$/u.test(noun) ? `${noun.slice(0, -1)}ies` : /(?:[sxz]|ch|sh)$/u.test(noun) ? `${noun}es` : `${noun}s`

/** A unit's kind, in the extraction's own words: a `service`, or an `implementation` no registration resolves. */
export const unitKind = (unit: DiUnit): string => (unit.serviceId ? 'service' : 'implementation')

/**
 * The summary bar's composition facts, what the kind counts can't say: units in both revisions whose service type,
 * implementation, lifetime or registration count changed (`1 lifetime changed`), then units renamed, by kind, each
 * filtering to the entities its units fold in. Units and links added and removed are the bar's kind counts.
 */
export function diFacts(model: ComparisonModel<DependencyInjectionExtraction>): SummaryFactItem[] {
  if (model.mode !== 'comparison') return []
  // Every unit, not only those drawn: the summary covers the whole document.
  const {before, after, ids, statuses} = diComposition(model)
  const both = ids.flatMap(id => {
    const a = before.get(id),
      b = after.get(id)
    return a && b
      ? [{unit: b, facets: unitFacets(a, b), renamed: statuses.get(id)!.renamed, parts: [...new Set([...a.parts, ...b.parts])]}]
      : []
  })
  const facts: SummaryFactItem[] = []
  const fact = (id: string, units: typeof both, noun: readonly [string, string], icon: IconName) => {
    if (units.length) {
      facts.push({
        type: 'fact',
        id,
        icon,
        count: units.length,
        noun: {singular: noun[0], plural: noun[1]},
        ids: [...new Set(units.flatMap(unit => unit.parts))],
      })
    }
  }
  for (const facet of Object.keys(facetNouns) as DiFacet[]) {
    const [singular, plural] = facetNouns[facet]
    fact(
      `${facet}-changed`,
      both.filter(unit => unit.facets.some(item => item.facet === facet)),
      [`${singular} changed`, `${plural} changed`],
      'changed',
    )
  }
  const kinds = [...new Set(both.map(unit => unitKind(unit.unit)))].toSorted((a, b) =>
    a === 'service' ? -1 : b === 'service' ? 1 : compareIds(a, b),
  )
  for (const kind of kinds) {
    fact(
      `${kind}-renamed`,
      both.filter(unit => unit.renamed && unitKind(unit.unit) === kind),
      [`${kind} renamed`, `${pluralOf(kind)} renamed`],
      'renamed',
    )
  }
  return facts
}

/**
 * The lifetime bands' fact (`layoutControl`): the dependencies After draws (or the extraction does) where a singleton
 * holds a scoped service (`isCaptive`), each filtering to the dependency and the two cards' parts, with those a
 * comparison made captive (a new dependency, or a lifetime change) as added.
 */
export function captiveFacts(model: ComparisonModel<DependencyInjectionExtraction>): SummaryFactItem[] {
  const {before, after, links} = diComposition(model)
  const captive = (units: ReadonlyMap<string, DiUnit>, from: string, to: string) => isCaptive(units.get(from), units.get(to))
  const now = links.filter(item => item.side !== 'before' && captive(after, item.link.from, item.link.to))
  if (!now.length) return []
  const added = now.filter(item => !(item.side === 'both' && captive(before, item.link.from, item.link.to))).length
  const ids = new Set<string>()
  for (const item of now) {
    ids.add(item.link.id)
    for (const part of [...(after.get(item.link.from)?.parts ?? []), ...(after.get(item.link.to)?.parts ?? [])]) ids.add(part)
  }
  return [
    {
      type: 'fact',
      id: 'captive',
      icon: 'error',
      count: now.length,
      noun: {singular: 'captive dependency', plural: 'captive dependencies'},
      ids: [...ids].slice(0, rendererLimits.summaryFactIds),
      ...(model.mode === 'comparison' && added ? {added} : {}),
      description: 'A singleton that holds a scoped service keeps one instance of it past the scope that owns it.',
    },
  ]
}
