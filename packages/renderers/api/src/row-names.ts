// What a declaration's row is called: its qualified names in the revisions it shows, and in a compact list the one
// name it is drawn by.
import type {Entity} from '@githubnext/projections-schemas'
import {routeNameUnder} from './routes.js'
import type {Side} from './signature.js'

/** Each revision's names of its declarations, by ID. */
export interface Names {
  before: ReadonlyMap<string, string>
  after: ReadonlyMap<string, string>
}

/** What a row needs to be named: its entity (and Before's when compared), the pane's revision, and the list's names. */
export interface Naming {
  entity: Entity
  previous?: Entity | undefined
  side?: Side | undefined
  names: Names
  compactNames: Names
  compact: boolean
  routePrefix: string | undefined
}

/** A revision's name of an entity: the pane's, or After's in the diff, Before's for a removed one. */
function nameIn(names: Names, entity: Entity, side: Side | undefined): string | undefined {
  const own = side === undefined ? undefined : names[side].get(entity.id)
  return own ?? names.after.get(entity.id) ?? names.before.get(entity.id)
}

/**
 * A row's names: its qualified name in each revision it compares (`ids`, Before's then After's); in a compact list,
 * the one it is drawn by (`qualified`) when both revisions name it alike and its label is the same, and that name as
 * the list writes it (`short`): from its package down, without the path prefix its section shows (`routeNameUnder`).
 */
export function rowNames({entity, previous, side, names, compactNames, compact, routePrefix}: Naming): {
  ids: string[]
  qualified: string | undefined
  short: string | undefined
} {
  const relabelled = previous !== undefined && previous.label !== entity.label
  const ids = previous
    ? [names.before.get(previous.id) ?? previous.id, names.after.get(entity.id) ?? entity.id]
    : [nameIn(names, entity, side) ?? entity.id]
  const alike = ids.every(id => id === ids[0])
  const qualified = compact && !relabelled && alike ? ids[0] : undefined
  if (qualified === undefined) return {ids, qualified, short: undefined}
  return {ids, qualified, short: routeNameUnder(nameIn(compactNames, entity, side) ?? qualified, routePrefix)}
}
