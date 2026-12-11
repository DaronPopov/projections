// Declarations that would share a name, told apart by the part of them that differs: how .NET documentation and IDEs
// name overloads (`AddRedis(IDistributedApplicationBuilder, String, Int32?)`), and an import names the same export of
// two packages (`@sveltejs/adapter-bun · AdapterOptions.envPrefix`). Only names that collide get the extra part, and
// a declaration's readable ID is the last resort.
import type {Entity, Extraction} from '@githubnext/projections-schemas'
import type {ComparisonModel} from '@githubnext/projections-renderer-kit'
import {mostIdDecodings} from './constants.js'

/** What goes between a declaration's package and its name, when its package tells it apart. */
export const PACKAGE_SEPARATOR = ' · '

/**
 * What can tell declarations of the same name apart, in the order each is tried: their packages, their parameters'
 * types without namespaces (`Int32?`), the same types in full (`System.Int32?`), and their readable IDs. Each is added
 * only where it tells apart some of the declarations still sharing a name.
 */
export type Part = 'package' | 'parameters' | 'types' | 'id'
const PARTS: readonly Part[] = ['package', 'parameters', 'types', 'id']

/** What a declaration offers to tell it apart: its package and each of its signatures' parameter types. */
export interface Facts {
  package?: string | undefined
  signatures: string[][]
}

/** What a declaration without facts offers to tell it apart: nothing. */
export const NO_FACTS: Facts = {signatures: []}

/** How a declaration is named once its parts are chosen. */
export interface Spelling {
  /** Its name spelled from its containers' labels (`Response.headers`). */
  base: string
  facts: Facts
  /** Its readable ID, the last resort. */
  readable: string
}

/** A declaration's name with `parts`: package first, then its parameters, or its readable ID alone. */
export function spell({base, facts, readable}: Spelling, parts: readonly Part[]): string {
  if (parts.includes('id')) return readable
  const owner = parts.includes('package') && facts.package ? `${facts.package}${PACKAGE_SEPARATOR}` : ''
  return `${owner}${base}${parameterList(facts, parts)}`
}

/** A declaration's parameter types, as a call lists them (`(IResourceBuilder<T>, Int32?)`), one list per signature. */
function parameterList(facts: Facts, parts: readonly Part[]): string {
  const full = parts.includes('types')
  if (!full && !parts.includes('parameters')) return ''
  return facts.signatures.map(types => `(${types.map(text => (full ? text : withoutNamespaces(text))).join(', ')})`).join(' | ')
}

/**
 * The parts each of `ids` needs to be told apart from the others in every revision. `names` gives a declaration's name
 * in each revision with any parts (undefined where it isn't in one). Declarations that share a name in either revision
 * are a group; tried in order, a part is added to a group's declarations only when it tells some of them apart in
 * some revision (fewer share a name), and those still sharing one go on with the parts after it. A name a part spells
 * can be one another declaration already has (`use(String)` for one of two `use`s, beside a `use(String)` of its
 * own), so the names are checked again across all of them, and any that now share one are told apart the same way,
 * until none do or no part tells them apart. Each round adds parts, never takes one away, so it ends.
 */
export function partsApart(
  ids: readonly string[],
  names: (id: string, parts: readonly Part[]) => readonly (string | undefined)[],
): Map<string, Part[]> {
  const chosen = new Map<string, Part[]>(ids.map(id => [id, []]))
  const current = (id: string) => names(id, chosen.get(id) ?? [])
  // A declaration's parts with `part` added, unless it has it already.
  const adding = (id: string, part: Part): Part[] => {
    const own = chosen.get(id) ?? []
    return own.includes(part) ? own : [...own, part]
  }
  const settle = (group: readonly string[], from: number): boolean => {
    const shared = sharing(group, current)
    for (const [index, part] of PARTS.entries()) {
      if (index < from) continue
      // A part that tells none of them apart in any revision is skipped.
      if (sharing(group, id => names(id, adding(id, part))) >= shared) continue
      for (const id of group) chosen.set(id, adding(id, part))
      for (const still of collisions(group, current)) settle(still, index + 1)
      return true
    }
    return false
  }
  for (let clashes = collisions(ids, current); clashes.length; clashes = collisions(ids, current)) {
    // Not `some`: every group is settled each round, not only the first that a part tells apart.
    const settled = clashes.map(group => settle(group, 0))
    if (!settled.includes(true)) break
  }
  return chosen
}

/** How many of `ids` share a name with another in some revision: each revision's names less its distinct ones. */
function sharing(ids: readonly string[], names: (id: string) => readonly (string | undefined)[]): number {
  const revisions: Set<string>[] = []
  let named = 0
  for (const id of ids) {
    for (const [side, name] of names(id).entries()) {
      if (name === undefined) continue
      named++
      revisions[side] ??= new Set()
      revisions[side].add(name)
    }
  }
  return named - revisions.reduce((distinct, seen) => distinct + seen.size, 0)
}

/**
 * The groups of declarations that share a name in some revision, each declaration in at most one: those linked by
 * sharing one name in one revision and another in the other are one group. Declarations whose names are their own in
 * every revision are in none.
 */
function collisions(ids: readonly string[], names: (id: string) => readonly (string | undefined)[]): string[][] {
  const root = new Map(ids.map(id => [id, id]))
  // Every ID passed on the way points at the root after a lookup, so chains across revisions stay short.
  const find = (id: string): string => {
    const path: string[] = []
    let at = id
    for (let up = root.get(at); up !== undefined && up !== at; up = root.get(at)) {
      path.push(at)
      at = up
    }
    for (const visited of path) root.set(visited, at)
    return at
  }
  const first = new Map<string, string>()
  for (const id of ids) {
    for (const [side, name] of names(id).entries()) {
      if (name === undefined) continue
      const key = `${side}\u0000${name}`
      const other = first.get(key)
      if (other === undefined) first.set(key, id)
      else root.set(find(id), find(other))
    }
  }
  const groups = new Map<string, string[]>()
  for (const id of ids) {
    const key = find(id)
    const group = groups.get(key)
    if (group) group.push(id)
    else groups.set(key, [id])
  }
  return [...groups.values()].filter(group => group.length > 1)
}

/** Each declaration's facts in one extraction: its parameters' types, and its package, its own or its nearest container's. */
export function factsOf(extraction: Extraction, parent: ReadonlyMap<string, string>): Map<string, Facts> {
  const byId = new Map(extraction.entities.map(entity => [entity.id, entity]))
  const facts = new Map<string, Facts>()
  for (const entity of extraction.entities) {
    let owner: string | undefined
    const seen = new Set<string>()
    for (let at: Entity | undefined = entity; at && owner === undefined && !seen.has(at.id); at = byId.get(parent.get(at.id) ?? '')) {
      seen.add(at.id)
      owner = packageOf(at)
    }
    facts.set(entity.id, {package: owner, signatures: signaturesOf(entity)})
  }
  return facts
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** A declaration's own package, as an extractor that reads several records it (`data.package`). */
function packageOf(entity: Entity): string | undefined {
  const value = entity.data?.package
  return typeof value === 'string' && value !== '' ? value : undefined
}

/** Each of a declaration's signatures' parameter types, from its contract (`data.contract.signatures`). */
function signaturesOf(entity: Entity): string[][] {
  const contract = entity.data?.contract
  const signatures = isRecord(contract) && Array.isArray(contract.signatures) ? contract.signatures : []
  return signatures.flatMap(signature => {
    if (!isRecord(signature) || !Array.isArray(signature.parameters)) return []
    return [
      signature.parameters.map(parameter => {
        const type = isRecord(parameter) && isRecord(parameter.type) ? parameter.type.text : undefined
        return typeof type === 'string' ? type : '?'
      }),
    ]
  })
}

/**
 * A string or template literal in a type, which is never shortened, or a qualifier: identifiers and the `.` after each, followed by
 * another identifier (`System.` in `System.Int32`).
 */
const QUALIFIED = /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\x60(?:[^\x60\\]|\\.)*\x60)|(?:[\p{L}_$][\p{L}\p{N}_$]*\.)+(?=[\p{L}_$])/gu

/**
 * A type's text without the namespaces it qualifies names with, as documentation lists overloads:
 * `Aspire.Hosting.ApplicationModel.IResourceBuilder<Aspire.Hosting.Redis.RedisCommanderResource>` is
 * `IResourceBuilder<RedisCommanderResource>`. String and template literals (`` `api.${string}` ``) are kept as they are.
 */
export function withoutNamespaces(text: string): string {
  return text.replaceAll(QUALIFIED, (_match, quoted: string | undefined) => quoted ?? '')
}

/** An ID as people read it: extractors percent-encode the IDs nested in it (`ts-api%3A(root)` is `ts-api:(root)`). */
export function readableId(id: string): string {
  let text = id
  for (let depth = 0; depth < mostIdDecodings && /%[0-9A-F]{2}/iu.test(text); depth++) {
    try {
      text = decodeURIComponent(text)
    } catch {
      break
    }
  }
  return text
}

/**
 * Each declaration's name as code would spell it: the labels of the declarations that contain it and its own, joined
 * with `.` (`Response.headers`), from one extraction's `contains` relationships. A label that already starts with its
 * container's label and a separator (`specify bundle add` in `specify bundle`) spells the path itself, so it replaces
 * that label instead of repeating it. Where two declarations would share a name, each gets the part that tells them
 * apart (see `partsApart`): its package (`@sveltejs/adapter-bun · AdapterOptions.envPrefix`), its parameters' types
 * (`WithHostPort(IResourceBuilder<RedisCommanderResource>, Int32?)`), or, as a last resort, its readable ID.
 */
export function qualifiedNames(extraction: Extraction): Map<string, string> {
  return comparisonNames({before: extraction, after: extraction}).after
}

/**
 * Both revisions' qualified names (see `qualifiedNames`). A declaration whose name is shared in either revision is told
 * apart by the same parts in both, chosen from its After facts (Before's when removed), so a name that becomes unique
 * (one of two same-named declarations removed) doesn't read as a rename.
 */
export function comparisonNames(
  model: Pick<ComparisonModel, 'before' | 'after'> & {entities?: ComparisonModel['entities']},
  relative = false,
): {
  before: Map<string, string>
  after: Map<string, string>
} {
  const revisions = [model.before, model.after].map(extraction => {
    const {names, parent} = spelledNames(extraction)
    // A compact list names declarations from their packages down; which names collide is decided on the full names.
    const shown = relative ? spelledNames(extraction, true).names : names
    return {names, shown, facts: factsOf(extraction, parent)}
  })
  // A declaration's name in a revision with parts, from that revision's facts.
  const spelled = (
    revision: (typeof revisions)[number],
    id: string | undefined,
    parts: readonly Part[],
    names = revision.names,
  ): string | undefined => {
    const base = id === undefined ? undefined : names.get(id)
    return base === undefined || id === undefined
      ? undefined
      : spell({base, facts: revision.facts.get(id) ?? NO_FACTS, readable: readableId(id)}, parts)
  }
  // Parts are chosen per declaration of the comparison, whose ID may differ between revisions (`previousIds`).
  const declarations = pairs(
    model,
    revisions.map(revision => [...revision.names.keys()]),
  )
  const parts = partsApart([...declarations.keys()], (key, tried) =>
    revisions.map((revision, side) => spelled(revision, declarations.get(key)?.[side], tried)),
  )
  const named = (revision: (typeof revisions)[number], side: number): Map<string, string> => {
    const keys = new Map([...declarations].flatMap(([key, ids]) => (ids[side] === undefined ? [] : [[ids[side], key] as const])))
    return new Map(
      [...revision.names.keys()].map(id => [id, spelled(revision, id, parts.get(keys.get(id) ?? id) ?? [], revision.shown) ?? id]),
    )
  }
  const [before, after] = revisions
  return {
    before: before ? named(before, 0) : new Map<string, string>(),
    after: after ? named(after, 1) : new Map<string, string>(),
  }
}

/**
 * The declarations of a comparison, each with its ID in Before and in After (`[before, after]`), by the comparison's
 * own key: its rows' pairs (`model.entities`), which match an entity whose ID changed, then every ID no row pairs, as
 * itself in each revision that has it.
 */
function pairs(model: {entities?: ComparisonModel['entities']}, ids: readonly (readonly string[])[]): Map<string, (string | undefined)[]> {
  const declarations = new Map<string, (string | undefined)[]>()
  const paired = ids.map(() => new Set<string>())
  for (const row of model.entities ?? []) {
    const sides = [row.before?.id, row.after?.id]
    declarations.set(row.id, sides)
    for (const [side, id] of sides.entries()) if (id !== undefined) paired[side]?.add(id)
  }
  for (const [side, list] of ids.entries()) {
    for (const id of list) {
      if (paired[side]?.has(id)) continue
      const sides = declarations.get(id) ?? ids.map(() => undefined)
      sides[side] = id
      declarations.set(id, sides)
    }
  }
  return declarations
}

/**
 * Each declaration's name spelled from its containers' labels and its own, before shared names are told apart, and
 * each declaration's container. `relative` names a nested declaration from its package down (see `packageName`), as
 * a compact list does under its package's row.
 */
function spelledNames(extraction: Extraction, relative = false): {names: Map<string, string>; parent: Map<string, string>} {
  const labels = new Map(extraction.entities.map(entity => [entity.id, entity.label]))
  const packages = new Set(extraction.entities.filter(isPackage).map(entity => entity.id))
  const parent = new Map<string, string>()
  for (const relationship of extraction.relationships) {
    if (relationship.kind === 'contains' && labels.has(relationship.from)) parent.set(relationship.to, relationship.from)
  }
  const names = new Map<string, string>()
  const written = packageNames(extraction.entities.filter(entity => packages.has(entity.id)).map(entity => entity.label))
  for (const {id, label} of extraction.entities) {
    const chain = [label]
    const seen = new Set([id])
    let root = id
    for (let up = parent.get(id); up !== undefined && !seen.has(up); up = parent.get(up)) {
      seen.add(up)
      chain.unshift(labels.get(up) ?? up)
      root = up
    }
    let [name, outer] = ['', '']
    for (const inner of chain) {
      if (name === '') name = inner
      else name = spellsPath(inner, outer) ? name.slice(0, name.length - outer.length) + inner : `${name}.${inner}`
      outer = inner
    }
    // Relative to its package, the name starts with the package's own name, however its labels spell the path.
    const [rootLabel = ''] = chain
    const shortened = relative && root !== id && packages.has(root) && name.startsWith(rootLabel)
    names.set(id, shortened ? `${written.get(rootLabel) ?? packageName(rootLabel)}${name.slice(rootLabel.length)}` : name)
  }
  return {names, parent}
}

/**
 * Whether `label` starts with its container's label and a separator, as a full path does (`specify bundle add`): a
 * character that can't continue an identifier (not a letter, digit, combining mark, `_`, `$` or joiner).
 */
function spellsPath(label: string, container: string): boolean {
  return (
    label.length > container.length &&
    label.startsWith(container) &&
    /^[^\p{ID_Continue}$\u200C\u200D]/u.test(label.slice(container.length))
  )
}

/** Whether a declaration is a package or module: the container a compact list's rows name theirs relative to. */
function isPackage(entity: Entity): boolean {
  const contract = entity.data?.contract
  const declaration = isRecord(contract) ? contract.declaration : undefined
  return declaration === 'package' || declaration === 'module'
}

/** A major-version segment of an import path (`v3` in `github.com/traefik/traefik/v3`), which isn't a package's name. */
const MAJOR_VERSION = /^v\d+$/u

/**
 * A package's own name, as code that imports it writes it: the last segment of an import path
 * (`github.com/traefik/traefik/v3/pkg/config/dynamic` is `dynamic`), before a major-version suffix
 * (`github.com/traefik/traefik/v3` is `traefik`). A name that isn't a path is its own.
 */
export function packageName(label: string): string {
  return ownSegments(label).at(-1) ?? label
}

/** An import path's segments up to its package's own name: without a major-version suffix (`/v3`). */
function ownSegments(label: string): string[] {
  const segments = label.split('/').filter(segment => segment !== '')
  const last = segments.at(-1)
  return last !== undefined && MAJOR_VERSION.test(last) && segments.length > 1 ? segments.slice(0, -1) : segments
}

/**
 * Each of an extraction's packages written as a compact list writes it: its own name (`packageName`), or where another
 * package has the same own name, as many of its import path's last segments as tell it apart (`client/dynamic` and
 * `server/dynamic` for `example.com/client/dynamic` and `example.com/server/dynamic`), so its declarations' names don't
 * read the same as the other's. By label.
 */
export function packageNames(labels: readonly string[]): Map<string, string> {
  const paths = new Map(labels.map(label => [label, ownSegments(label)]))
  const suffix = (label: string, length: number) => (paths.get(label) ?? []).slice(-length).join('/')
  const written = new Map<string, string>()
  // Whether another package's path ends in the same `length` segments as `label`'s.
  const shared = (label: string, length: number) => labels.some(other => other !== label && suffix(other, length) === suffix(label, length))
  for (const [label, segments] of paths) {
    let length = 1
    while (length < segments.length && shared(label, length)) length++
    written.set(label, segments.length ? suffix(label, length) : label)
  }
  return written
}
