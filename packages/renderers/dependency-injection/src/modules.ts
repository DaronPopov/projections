// Large containers grouped by module: which module a unit belongs to, and which modules fold into one card (deck decision
// 2026-12-08-large-di-legibility). Modules are how people think about a large container, and folding the unchanged ones
// shrinks a container of thousands of registrations to tens of cards while keeping where each change sits.
import type {Entity} from '@githubnext/projections-schemas'
import type {EntityChange} from '@githubnext/projections-renderer-sdk/presentation'
import {compareIds} from '@githubnext/projections-renderer-kit'
import {diFoldPrefix, diFoldThreshold, diGroupLimit} from './constants.js'
import type {DiUnit} from './model.js'

const text = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined)

/**
 * The module a type ID names, by each extractor's convention: `.NET`'s `Assembly:Namespace.Type` (dotnet-di's type IDs)
 * names its assembly, and a fully qualified JVM name (`com.example.orders.OrderService`, spring-di's) its package, the
 * package of its outermost class when it is nested. A bare name (`OrderService`) names none. A generic type's arguments
 * don't count (`List<com.example.Order>`).
 */
export function moduleOfType(type: string | undefined): string | undefined {
  const name = type?.split(/[<[]/u)[0]
  if (!name) return undefined
  const assembly = name.indexOf(':')
  if (assembly > 0) return name.slice(0, assembly)
  // A JVM package's names are lower case and a class's capitalised, so a nested class (`java.time.Clock.SystemClock`)
  // is in the package before its outermost class; a name with no capitalised part ends in its class.
  const segments = name.split('.')
  const outermost = segments.findIndex(segment => /^\p{Lu}/u.test(segment))
  const end = outermost === -1 ? segments.length - 1 : outermost
  return end > 0 ? segments.slice(0, end).join('.') : undefined
}

/**
 * The module a unit belongs to: the one its registration or service names (NestJS's `module`), else the assembly or
 * package of its implementation's type, else its service's (`moduleOfType`). A unit with none of these belongs to none.
 * Read from the revision that has the entity, the later one first.
 */
export function unitModule(unit: DiUnit, rows: ReadonlyMap<string, EntityChange<Entity>>): string | undefined {
  const entity = (id: string | undefined) => {
    const row = id === undefined ? undefined : rows.get(id)
    return row?.after ?? row?.before
  }
  const registration = entity(unit.registrationId),
    service = entity(unit.serviceId),
    implementation = entity(unit.implementationId)
  return (
    text(registration?.data?.module) ??
    text(service?.data?.module) ??
    moduleOfType(text(implementation?.data?.type)) ??
    moduleOfType(text(service?.data?.type))
  )
}

/**
 * A module's units folded into one card: its name, the units the card stands for, and whether they are some of the
 * module's, the rest of it drawn open around them (`partial`, the card drawn in the module's frame), or all of it.
 */
export interface DiFold {
  id: string
  module: string
  members: string[]
  partial: boolean
  /** How many registrations its units hold: a unit lists every registration of its service (`DiUnit.registrations`). */
  registrations: number
}

/** Which modules a composition folds, and how it groups the units it draws (see `foldModules`). */
export interface DiModuleFolds {
  /** Each fold, by its card's ID. */
  folds: Map<string, DiFold>
  /** The fold card each folded unit is drawn as. */
  foldOf: Map<string, string>
  /** Each open module's cards, by module: its units drawn open and, when some are folded, their fold's card. */
  groups: Map<string, string[]>
}

const none = (): DiModuleFolds => ({folds: new Map(), foldOf: new Map(), groups: new Map()})

/** A module's fold card ID. */
export const foldId = (module: string) => `${diFoldPrefix}${module}`

/** Whether a card is a fold's (`foldId`). */
export const isFoldId = (id: string) => id.startsWith(diFoldPrefix)

/**
 * The units a large composition draws open (the Changes scope's rule, #660): each changed unit and each unit a link
 * joins to one, as neutral context.
 */
function nearChanges(changed: ReadonlySet<string>, links: readonly {from: string; to: string}[]): Set<string> {
  const near = new Set(changed)
  for (const {from, to} of links) {
    if (changed.has(from)) near.add(to)
    if (changed.has(to)) near.add(from)
  }
  return near
}

/**
 * How a composition of `ids` is drawn by module (deck decision 2026-12-08-large-di-legibility, grouped by module and
 * folded, starting from the Changes scope). Above `threshold` units in any module, each module is drawn open, in a
 * frame of its own, with its units near the changes (`nearChanges`) and one card folding the rest of it; a module with
 * none of its units near a change folds into one card, outside any frame. A module the person opened (`open`, by its
 * fold card's ID) is drawn whole. Units in no module are drawn as they are, never folded nor framed. At or below the
 * threshold nothing folds or groups, and the composition is drawn as before; so it is when the grouping, before the
 * person opens anything, would still draw more than `limit` cards (`diGroupLimit`).
 */
export function foldModules(
  ids: readonly string[],
  moduleOf: (id: string) => string | undefined,
  changed: ReadonlySet<string>,
  links: readonly {from: string; to: string}[],
  open: ReadonlySet<string> = new Set(),
  threshold: number = diFoldThreshold,
  limit: number = diGroupLimit,
): DiModuleFolds {
  if (ids.length <= threshold) return none()
  const modules = new Map<string, string[]>()
  for (const id of ids) {
    const module = moduleOf(id)
    if (module === undefined) continue
    const members = modules.get(module)
    if (members) members.push(id)
    else modules.set(module, [id])
  }
  if (!modules.size) return none()
  const near = nearChanges(changed, links)
  const fold = (opened: ReadonlySet<string>): DiModuleFolds => {
    const result = none()
    for (const [module, members] of [...modules].toSorted(([a], [b]) => compareIds(a, b))) {
      const id = foldId(module)
      const shown = opened.has(id) ? members : members.filter(member => near.has(member))
      const folded = members.filter(member => !shown.includes(member))
      if (folded.length) {
        result.folds.set(id, {id, module, members: folded, partial: shown.length > 0, registrations: folded.length})
        for (const member of folded) result.foldOf.set(member, id)
      }
      if (shown.length) result.groups.set(module, folded.length ? [...shown, id] : shown)
    }
    return result
  }
  // Whether to group is decided as it first opens, so opening a module never ungroups the rest.
  const first = fold(new Set())
  if (ids.length - first.foldOf.size + first.folds.size > limit) return none()
  return open.size ? fold(open) : first
}
