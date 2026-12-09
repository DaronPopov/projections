// Context a renderer adds to the Changes scope to place its changes (`MountOptions.scope` `context`), by following the
// relationships its domain draws them along.
import {isContainment} from '@githubnext/projections-renderer-sdk/presentation'
import type {ComparisonModel} from './model.js'
import {changesScope, isFold, scopedModel, type ScopedParts} from './scope.js'
import {sides} from './scope-parts.js'
import {connectingContext, type NeighbourGroup} from './scope-neighbourhood.js'

/** Which relationships `followContext` follows, by kind: to an item's sources (`incoming`), or its targets (`outgoing`). */
export interface ContextPaths {
  /** Follow a relationship of this kind from its target back to its source (a dependency to the package that needs it). */
  incoming?: (kind: string) => boolean
  /** Follow a relationship of this kind from its source to its target (a probe to the hook it attaches to). */
  outgoing?: (kind: string) => boolean
}

/**
 * The rows that place a comparison's changes along the relationships `paths` names, transitively: from each changed
 * entity and each end of a changed relationship, in whichever revision has them, every entity reached and the
 * relationships followed to it. For example a changed package's dependents up to the workspace, or a changed selector's
 * probe, the probe's policy and the hook it attaches to.
 */
export function followContext(model: ComparisonModel, changes: ReadonlySet<string>, paths: ContextPaths): Set<string> {
  interface Step {
    relationship: string
    entity: string
  }
  const next = new Map<string, Step[]>()
  const link = (from: string | undefined, step: Step) => {
    if (from === undefined) return
    const list = next.get(from) ?? []
    list.push(step)
    next.set(from, list)
  }
  const ends = new Map<string, string[]>()
  for (const row of model.relationships) {
    for (const side of sides) {
      const item = row[side]
      if (!item) continue
      const from = model.entityRow[side].get(item.from),
        to = model.entityRow[side].get(item.to)
      ends.set(row.id, [...(ends.get(row.id) ?? []), ...[from, to].filter((id): id is string => id !== undefined)])
      if (from === undefined || to === undefined) continue
      if (paths.incoming?.(item.kind)) link(to, {relationship: row.id, entity: from})
      if (paths.outgoing?.(item.kind)) link(from, {relationship: row.id, entity: to})
    }
  }
  const start = [
    ...model.entities.filter(row => changes.has(row.id)).map(row => row.id),
    ...model.relationships.filter(row => changes.has(row.id)).flatMap(row => ends.get(row.id) ?? []),
  ]
  const found = new Set<string>()
  const visited = new Set<string>()
  for (let stack = [...start], id = stack.pop(); id !== undefined; id = stack.pop()) {
    if (visited.has(id)) continue
    visited.add(id)
    for (const step of next.get(id) ?? []) {
      found.add(step.relationship)
      found.add(step.entity)
      stack.push(step.entity)
    }
  }
  return found
}

/**
 * What a subset canvas needs to place what a scope shows, beyond the host's scope: each changed entity's owner, and the
 * containers of everything shown. An entity's owner, in either revision, is the one entity it is related to when that
 * entity points to it, whatever the relationship's kind (a command its flags', a table its columns'), so a changed part
 * never floats without the item it belongs to. An entity related to more than one (a package its dependents, a
 * parameter a policy reads and a database uses) has none. Containers
 * (`isContainment`) are followed transitively, in either revision. Returns the entity row IDs `shown` doesn't hold.
 */
export function placingContext(model: ComparisonModel, changes: ReadonlySet<string>, shown: ReadonlySet<string>): Set<string> {
  const sources = new Map<string, Set<string>>()
  const containers = new Map<string, Set<string>>()
  const add = (map: Map<string, Set<string>>, key: string, value: string) => {
    const set = map.get(key) ?? new Set<string>()
    set.add(value)
    map.set(key, set)
  }
  for (const side of sides) {
    const contains = isContainment(model[side])
    const rowOf = model.entityRow[side]
    const into = new Map<string, Set<string>>()
    const neighbours = new Map<string, Set<string>>()
    for (const relationship of model[side].relationships) {
      const from = rowOf.get(relationship.from)
      const to = rowOf.get(relationship.to)
      if (from === undefined || to === undefined || from === to) continue
      add(into, to, from)
      add(neighbours, to, from)
      add(neighbours, from, to)
      if (contains(relationship)) add(containers, to, from)
    }
    // An owner: the entity's only neighbour, pointing to it.
    for (const [to, from] of into) {
      if (from.size === 1 && neighbours.get(to)?.size === 1) for (const id of from) add(sources, `${side}\n${to}`, id)
    }
  }
  const found = new Set<string>()
  const stack = model.entities.filter(row => shown.has(row.id)).map(row => row.id)
  for (const row of model.entities) {
    if (!changes.has(row.id)) continue
    for (const side of sides) {
      stack.push(...(sources.get(`${side}\n${row.id}`) ?? []))
    }
  }
  for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
    if (!shown.has(id)) {
      if (found.has(id)) continue
      found.add(id)
    }
    for (const parent of containers.get(id) ?? []) if (!shown.has(parent) && !found.has(parent)) stack.push(parent)
  }
  return found
}

/** What a subset renderer names to place its changes (`MountOptions.scope` `context`). */
export type NamedContext = (all: ComparisonModel, changes: ReadonlySet<string>, renderer: string) => Iterable<string>

/** What a subset canvas shows beyond a Changes scope (`subsetContext`). */
export interface SubsetContext {
  /** Row IDs drawn as context, none the scope shows. */
  ids: string[]
  /** Neighbours drawn as one card each (`connectingContext`), by the group card's ID. */
  groups: ReadonlyMap<string, NeighbourGroup>
}

/**
 * What a subset canvas shows beyond a Changes scope, as context: the items the renderer names (`named`) that the scope
 * doesn't show, what places them and the scope's own (`placingContext`), then what keeps every card drawn connected
 * when All connects it (`connectingContext`, by the canvas's `parts` policy, grouping where the canvas draws groups),
 * and what places that.
 */
export function subsetContext(
  model: ComparisonModel,
  scope: {changes: ReadonlySet<string>; shown: ReadonlySet<string>},
  named: NamedContext | undefined,
  renderer: string,
  parts: ScopedParts = 'omit',
  group = false,
): SubsetContext {
  const more = named ? [...new Set(named(model, scope.changes, renderer))].filter(id => !scope.shown.has(id)) : []
  const withNamed = more.length ? new Set([...scope.shown, ...more]) : scope.shown
  const placed = [...placingContext(model, scope.changes, withNamed)]
  const drawn = placed.length ? new Set([...withNamed, ...placed]) : withNamed
  const connecting = connectingContext(model, drawn, parts, group)
  const connected = connecting.ids.length ? new Set([...drawn, ...connecting.ids]) : drawn
  const placedMore = connecting.ids.length ? [...placingContext(model, scope.changes, connected)] : []
  return {ids: [...more, ...placed, ...connecting.ids, ...placedMore], groups: connecting.groups}
}

/**
 * What a subset canvas draws of the whole Changes scope beyond the scope itself, as the host should count it: every row
 * of its model (`scopedModel` of the scope and its `subsetContext`, with the renderer's `parts` policy) the scope doesn't
 * show, entities and relationships alike, but not the folds standing for parts it leaves out, nor a neighbour group's
 * members (`group`), which its card stands for. Empty outside a comparison.
 */
export function drawnBeyondScope(
  model: ComparisonModel,
  parts: ScopedParts,
  named: NamedContext | undefined,
  renderer: string,
  group = false,
): string[] {
  const scope = changesScope(model, {query: '', changesOnly: true, ids: null})
  if (!scope) return []
  const extra = subsetContext(model, scope, named, renderer, parts, group).ids
  const shown = extra.length ? new Set([...scope.shown, ...extra]) : scope.shown
  const drawn = scopedModel(model, shown, parts).model
  return [...drawn.entities, ...drawn.relationships].map(row => row.id).filter(id => !scope.shown.has(id) && !isFold(id))
}
