import {isKind, type DependencyInjectionExtraction, type Entity} from '@githubnext/projections-schemas'
import {compareIds} from '@githubnext/projections-renderer-kit'
import {
  conventionalName,
  distinguishLookalikes,
  indexComposition,
  lifetimeOf,
  resolveLinks,
  scopeOf,
  shortName,
  text,
  typeOf,
} from './composition.js'
import {anonymousEffectTag, anonymousEffectTags, effectTagNames} from './effect-tags.js'
import {unnamedFactory} from './constants.js'

/** A service's shown type: an anonymous Effect service's name from `tagNames`, otherwise its type's short name. */
function shownType(entity: Entity | undefined, fallback: string, tagNames: ReadonlyMap<string, string>): string {
  const tag = anonymousEffectTag(entity)
  if (tag) return tagNames.get(tag) ?? effectTagNames([tag]).get(tag) ?? tag
  return shortName(typeOf(entity) ?? fallback)
}

export type Lifetime = 'singleton' | 'scoped' | 'transient' | 'unknown'

/**
 * Rule "a factory reads as its factory": a registration that declares itself a factory (`registrationKind: 'factory'`)
 * and has no implementation type reads as the factory its extraction names (`data.factory`, as written), or as
 * `unnamedFactory` when it names none, never as its service registered as its own type. A factory with an
 * implementation (a NestJS `useFactory` function, an Effect layer) reads as that implementation, as any registration
 * does. Every registration's factory is named apart where its extractor tells them apart (dotnet-di's `#2`), so a
 * service's factory rows read apart too.
 */
function factoryOf(registration: Entity | undefined): string | undefined {
  if (text(registration?.data?.registrationKind) !== 'factory') return undefined
  return text(registration?.data?.factory) ?? unnamedFactory
}

/**
 * One registration of a service, as its card lists it when the service has several (see `listsRegistrations`): what it
 * binds the service to and for how long. `resolved` marks the last one, which the container returns for a single
 * injection (`GetService<T>`); a collection injection (`IEnumerable<T>`, `IConfigureOptions<T>`'s consumers) gets them all.
 */
export interface DiRegistration {
  /** The registration entity. */
  id: string
  /** The relationship that lists it under its service (and holds its place, `ordinal`, where an extractor writes it there). */
  link?: string | undefined
  implementationId?: string | undefined
  /** The implementation's shown name, or the contract an alias registration forwards to. */
  implementation: string
  lifetime: Lifetime
  scope?: string | undefined
  declaredLifetime?: Lifetime | undefined
  aliasOf?: string | undefined
  /** The last registration, which a single injection resolves. */
  resolved: boolean
  /** Its place among its service's registrations in its own revision, from 0, and how many that revision has. */
  position: number
  count: number
}

/**
 * One composed dependency-injection unit. A container registration is three
 * semantic entities — the requested contract, the registration that binds it,
 * and the implementation that satisfies it — but it is a single decision, so
 * presentation folds the triple into one inspectable unit.
 */
export interface DiUnit {
  id: string
  serviceId?: string | undefined
  registrationId?: string | undefined
  implementationId?: string | undefined
  contract?: string | undefined
  /** The service's type as shown, also when it is registered as its own type (a card listing registrations names it). */
  service?: string | undefined
  /** The resolved registration's implementation: the last registration's, which a single injection gets. */
  implementation: string
  lifetime: Lifetime
  /**
   * The container's own name for the lifetime when it says more than `lifetime`
   * (`prototype`, `request`, `session`), from the registration's `data.scope`.
   */
  scope?: string | undefined
  /** The lifetime the registration asked for, when the container changed it (a singleton that injects a scoped service). */
  declaredLifetime?: Lifetime | undefined
  /** The contract of the service an alias registration forwards to (`useExisting`). */
  aliasOf?: string | undefined
  key?: string | undefined
  /** The registration's container name or module, when it tells otherwise identical cards apart. */
  note?: string | undefined
  registrations: number
  /**
   * The implementations that inject every registration of the service at once (a collection injection: .NET's
   * `IEnumerable<T>`, Spring's `List<T>`), by name and sorted, from its `dependsOn` links with `collection`. Absent when
   * the extraction records none: a consumer the extractor doesn't see (the .NET options pipeline's open generic
   * `OptionsFactory<T>`, which it never constructs) is not there, so absence doesn't say the others go unused.
   */
  collectedBy?: string[] | undefined
  /** Every registration of the service, in registration order (`data.ordinal`); the last is `resolved`. */
  entries: DiRegistration[]
  /** Every entity the unit folds in: its service, each registration and each implementation. */
  parts: string[]
}

export interface DiLink {
  id: string
  from: string
  to: string
  parameter?: string | undefined
  collection: boolean
  optional: boolean
  resolution: boolean
  /** An alias registration forwarding to the service it names, not an injection. */
  alias: boolean
}

export interface DiModel {
  units: DiUnit[]
  links: DiLink[]
}

/**
 * Composition is derived from endpoint kinds rather than relationship kinds so
 * an extractor that labels its relationships differently still resolves.
 * IDs are the extraction's own entity and relationship IDs.
 */
export function buildDiModel(
  state: Pick<DependencyInjectionExtraction, 'entities' | 'relationships'>,
  /** How anonymous Effect services read (`effectTagNames`); a comparison passes both revisions' so a name holds across them. */
  tagNames: ReadonlyMap<string, string> = effectTagNames(anonymousEffectTags(state.entities)),
): DiModel {
  const {nodes, registrations, places, links: listedBy, implementations, aliases, dependencies} = indexComposition(state)
  const units: DiUnit[] = []
  const unitOfImplementation = new Map<string, string>()
  const claimed = new Set<string>()
  // Registration IDs come from edges to `registration` entities, whose typed data the vocabulary guarantees.
  const registrationOf = (id: string | undefined) => {
    const node = nodes.get(id ?? '')
    return node && isKind(node, 'registration') ? node : undefined
  }
  for (const service of state.entities.filter(node => isKind(node, 'service'))) {
    // Registration order: the link's `ordinal`, or the registration's own where an extractor writes it there.
    const placeOf = (id: string) => places.get(id) ?? registrationOf(id)?.data.ordinal ?? 0
    const registrationIds = (registrations.get(service.id) ?? []).toSorted((a, b) => {
      const left = placeOf(a)
      const right = placeOf(b)
      return left === right ? compareIds(a, b) : left - right
    })
    // A single injection resolves the last registration, so it is the card's headline; every registration is listed
    // (`entries`), as a collection injection gets them all.
    const registration = registrationOf(registrationIds.at(-1))
    const implementationId = registration ? implementations.get(registration.id) : undefined
    const implementation = implementationId ? nodes.get(implementationId) : undefined
    const alias = registration ? aliases.get(registration.id) : undefined
    const aliasOf = alias ? shownType(nodes.get(alias.to), alias.to, tagNames) : undefined
    const implementationType = typeOf(implementation) ?? registration?.data.implementation
    const factory = implementationType === undefined ? factoryOf(registration) : undefined
    const contractType = typeOf(service)
    const serviceName = shownType(service, service.label, tagNames)
    const selfRegistered = !factory && (!implementationType || implementationType === contractType)
    const parts = [service.id]
    for (const id of registrationIds) {
      claimed.add(id)
      parts.push(id)
      // Earlier registrations stay enumerable; their implementations are part of this stacked unit.
      const earlier = implementations.get(id)
      if (earlier && !claimed.has(earlier)) {
        claimed.add(earlier)
        parts.push(earlier)
        unitOfImplementation.set(earlier, service.id)
      }
    }
    if (implementationId && !parts.includes(implementationId)) parts.push(implementationId)
    if (implementationId) {
      claimed.add(implementationId)
      unitOfImplementation.set(implementationId, service.id)
    }
    if (alias) {
      dependencies.push({id: alias.id, from: service.id, to: alias.to, collection: false, optional: false, resolution: false, alias: true})
    }
    const lifetime = lifetimeOf(registration?.data.lifetime)
    const declaredLifetime = registration?.data.declaredLifetime === undefined ? undefined : lifetimeOf(registration.data.declaredLifetime)
    const listed = registrationIds.flatMap((id, index): Omit<DiRegistration, 'position' | 'count'>[] => {
      const entry = registrationOf(id)
      if (!entry) return []
      const entryImplementationId = implementations.get(id)
      const entryAlias = aliases.get(id)
      const entryAliasOf = entryAlias ? shownType(nodes.get(entryAlias.to), entryAlias.to, tagNames) : undefined
      const entryLifetime = lifetimeOf(entry.data.lifetime)
      const entryDeclared = entry.data.declaredLifetime === undefined ? undefined : lifetimeOf(entry.data.declaredLifetime)
      const entryType = typeOf(entryImplementationId ? nodes.get(entryImplementationId) : undefined) ?? entry.data.implementation
      return [
        {
          id,
          link: listedBy.get(id),
          implementationId: entryImplementationId,
          implementation: entryAliasOf ?? (entryType === undefined ? (factoryOf(entry) ?? serviceName) : shortName(entryType)),
          lifetime: entryLifetime,
          scope: scopeOf(entry.data.scope, entryLifetime),
          declaredLifetime: entryDeclared !== entryLifetime ? entryDeclared : undefined,
          aliasOf: entryAliasOf,
          resolved: index === registrationIds.length - 1,
        },
      ]
    })
    const entries = listed.map((entry, position): DiRegistration => ({...entry, position, count: listed.length}))
    const name = text(service.data.name)
    const shownContract = selfRegistered ? undefined : serviceName
    const shownImplementation = aliasOf ?? factory ?? (implementationType === undefined ? serviceName : shortName(implementationType))
    units.push({
      id: service.id,
      serviceId: service.id,
      registrationId: registration?.id,
      implementationId,
      contract: aliasOf ? serviceName : shownContract,
      service: serviceName,
      implementation: shownImplementation,
      lifetime,
      scope: scopeOf(registration?.data.scope, lifetime),
      declaredLifetime: declaredLifetime !== lifetime ? declaredLifetime : undefined,
      aliasOf,
      key: service.data.key !== 'unkeyed' ? service.data.key : undefined,
      // A container name (a Spring bean name) only when it is not the one derived from the type.
      note:
        name && ![conventionalName(shownImplementation), conventionalName(shownContract)].includes(name)
          ? name
          : (text(registration?.data.module) ?? text(service.data.module)),
      registrations: Math.max(1, registrationIds.length),
      entries,
      parts,
    })
  }
  // Implementations no registration resolves are still real; never hide them.
  for (const node of state.entities) {
    if (node.kind !== 'implementation' || claimed.has(node.id)) continue
    unitOfImplementation.set(node.id, node.id)
    units.push({
      id: node.id,
      implementationId: node.id,
      implementation: shortName(typeOf(node) ?? node.id),
      lifetime: 'unknown',
      registrations: 0,
      entries: [],
      parts: [node.id],
    })
  }

  distinguishLookalikes(units, nodes)
  const links = resolveLinks(dependencies, units, unitOfImplementation)
  markCollectors(units, links)
  units.sort((a, b) => compareIds(a.id, b.id))
  links.sort((a, b) => compareIds(a.id, b.id))
  return {units, links}
}

/** Each unit's collection consumers (`DiUnit.collectedBy`): the units whose links inject it as a collection, by name. */
function markCollectors(units: readonly DiUnit[], links: readonly DiLink[]): void {
  const byId = new Map(units.map(unit => [unit.id, unit]))
  for (const link of links) {
    const target = byId.get(link.to)
    const from = byId.get(link.from)
    if (!link.collection || link.alias || link.resolution || !target || !from) continue
    target.collectedBy = [...new Set([...(target.collectedBy ?? []), from.implementation])].toSorted((a, b) => a.localeCompare(b))
  }
}

/** Rows a unit presents, for search and selection: its service, and each registration and its implementation. */
export function unitParts(unit: DiUnit): string[] {
  const ids = [
    unit.serviceId,
    unit.registrationId,
    unit.implementationId,
    ...unit.entries.flatMap(entry => [entry.id, entry.implementationId]),
  ]
  return [...new Set(ids.filter((part): part is string => !!part))]
}
