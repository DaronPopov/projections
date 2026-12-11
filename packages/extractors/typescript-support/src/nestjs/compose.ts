import type {Extraction, Json} from '../types.js'
import {extraction} from '../shared.js'
import {compareIds} from '../values.js'
import {ArchitectureItems} from './entities.js'
import {classOrigins, withRegisteredClasses} from './classes.js'
import {moduleKeys, tokenIdentities} from './identity.js'
import {linksOf, registrationsOf, type Link, type Registrations} from './links.js'
import type {Graph, NestModule, Registration, Wrapper} from './model.js'

export interface Composition {
  root: string
  rootName: string
  entry: string | undefined
  include: string
  nestVersion: string
  graph: Graph
  modules: NestModule[]
  coreProviders: Set<unknown>
  /**
   * The exports of each repository source, and each package file, loaded as an ES module, which CommonJS's module cache
   * doesn't hold.
   */
  esModules: Map<string, unknown>
}

/**
 * The registrations an extraction keeps, by their wrappers: every one with `include: all`; otherwise the
 * application's, and the framework registrations they inject. Only the application's own injections count, never
 * those of a framework registration kept along the way: following those would reach as far down a framework's chain
 * (a queue, its options, their holder, the shared configuration) as the links' order happened to allow.
 */
function keptRegistrations(registrations: Registrations, links: Link[], include: string): Set<Wrapper> {
  const own = new Set<Registration>()
  for (const registration of registrations.byWrapper.values()) {
    if (include === 'all' || registration.application) own.add(registration)
  }
  const kept = new Set(own)
  for (const link of links) if (own.has(link.from)) kept.add(link.to)
  return new Set([...kept].map(registration => registration.wrapper))
}

/** The composed container as an `architecture/v0` extraction. */
export function compose(input: Composition): Extraction {
  const origins = withRegisteredClasses(classOrigins(input.root, input.esModules), input.modules)
  const classes = origins.application
  const unkept = tokenIdentities(input.modules, origins)
  const keys = moduleKeys(input.modules, input.coreProviders, unkept.tokenLabel)
  const applicationModule = (module: NestModule): boolean => classes.has(module.metatype)
  // Which registrations are kept doesn't depend on their IDs, but their class tokens' IDs depend on which are kept: a
  // class the extraction drops never renames one it keeps.
  const provisional = registrationsOf(input.modules, keys, unkept.tokenId, input.coreProviders, applicationModule)
  const keptWrappers = keptRegistrations(provisional, linksOf(input.graph, provisional), input.include)
  const tokens = tokenIdentities(
    input.modules,
    origins,
    [...keptWrappers].map(wrapper => wrapper.token),
  )
  const items = new ArchitectureItems(classes, keys, tokens)
  const registrations = registrationsOf(input.modules, keys, tokens.tokenId, input.coreProviders, applicationModule)
  const links = linksOf(input.graph, registrations)
  const kept = new Set([...keptWrappers].flatMap(wrapper => registrations.byWrapper.get(wrapper) ?? []))

  const keptModules = new Set([...input.modules.filter(applicationModule), ...[...kept].map(registration => registration.module)])
  items.addModules(input.modules, keptModules, input.rootName)
  for (const registration of kept) items.addRegistration(registration)
  for (const link of links) if (kept.has(link.from) && kept.has(link.to)) items.addLink(link)

  const unique = <T extends {id: string}>(values: T[]): T[] =>
    [...new Map(values.map(item => [item.id, item])).values()].toSorted((a, b) => compareIds(a.id, b.id))
  const metadata: Record<string, Json> = {
    nestjs: input.nestVersion,
    rootModule: input.rootName,
    include: input.include,
    limitations: [
      "Composed in NestJS preview mode: no provider is instantiated and factories are not invoked, so a value provider's implementation is its value's class only when that class is known.",
      'Enhancers (guards, interceptors, pipes and filters bound with decorators) and middleware are not registrations; providers bound to APP_GUARD and similar tokens are.',
      input.include === 'all'
        ? "Every module and provider, including Nest's internal core module."
        : "Application modules' providers and controllers, plus the framework providers they inject.",
    ],
  }
  if (input.entry) metadata.entry = input.entry
  // Loaded modules whose exports couldn't be listed: their classes are named as the application's would be.
  if (origins.unread.length) metadata.unreadModules = origins.unread
  return extraction('architecture/v0', unique(items.entities), unique(items.relationships), metadata)
}
