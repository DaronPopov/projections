import type {Entity} from '@githubnext/projections-schemas'
import type {ComparisonModel} from '@githubnext/projections-renderer-kit'
import type {EntityChange} from '@githubnext/projections-renderer-sdk/presentation'
import {bandsOf} from './bands.js'

/** Which revision a frame shows: one of them, or the diff's union of both. */
export type Side = 'before' | 'after' | 'diff'

/** Which way a message travels: from the editor to the server, the other way, or both ways (`$/progress`). */
export type Direction = 'toServer' | 'toEditor' | 'both'

/** A request is answered; a notification isn't. */
export type MessageKind = 'request' | 'notification'

/** One message the editor and the server exchange: a `message:<method>` entity. */
export interface Message {
  row: EntityChange<Entity>
  /** The version the frame shows: the side's, or in the diff the After version (Before for a removal). */
  entity: Entity
  /** In the diff, the Before version of a modified message. */
  previous: Entity | undefined
  method: string
  kind: MessageKind
  direction: Direction
  /** Whether the LSP specification defines the method; everything else is the server's own protocol. */
  standard: boolean
  params: string | undefined
  result: string | undefined
  /** The feature area the projection declares for the method, if any. */
  feature: string | undefined
}

/** The messages of one method namespace (`fsharp/`, `textDocument/`), in flow order. */
export interface Band {
  id: string
  /** The method namespace (`fsharp`), or the feature the projection declares for these methods. */
  namespace: string
  title: string
  /** Whether the projection declared this grouping (a feature's name) rather than it being the methods' namespace. */
  declared: boolean
  /** Whether the band holds any of the server's own methods. */
  custom: boolean
  messages: Message[]
}

/** A payload type a custom message carries: a `type:<full name>` entity. */
export interface PayloadType {
  row: EntityChange<Entity>
  entity: Entity
  name: string
}

export interface Field {
  name: string
  type: string
  optional: boolean
}

export interface Surface {
  /** Bands holding the server's own methods, largest first. */
  custom: Band[]
  /** Bands of standard LSP methods only, lifecycle first. */
  standard: Band[]
  messages: Message[]
  types: PayloadType[]
  /** Payload types by name, for the types a message's params and result mention. */
  typesByName: ReadonlyMap<string, PayloadType>
  /** For each payload type row, the methods whose payloads mention it. */
  carriers: ReadonlyMap<string, string[]>
}

/** A nonempty string, or undefined. */
export const text = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined)

/** A JSON object, as an extraction's open `data` holds them. */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export function dataOf(entity: Entity): Record<string, unknown> {
  return entity.data ?? {}
}

function directionOf(value: unknown): Direction {
  return value === 'toEditor' || value === 'both' ? value : 'toServer'
}

function shown(row: EntityChange<Entity>, side: Side): Entity | undefined {
  if (side === 'before') return row.before
  if (side === 'after') return row.after
  return row.after ?? row.before
}

function messageOf(row: EntityChange<Entity>, entity: Entity, side: Side): Message {
  const data = dataOf(entity)
  const method = text(data.method) ?? entity.label
  const kind: MessageKind = entity.kind === 'notification' ? 'notification' : 'request'
  const previous = side === 'diff' && row.before && row.after && row.status === 'modified' ? row.before : undefined
  return {
    row,
    entity,
    previous,
    method,
    kind,
    direction: directionOf(data.direction),
    standard: data.standard === true,
    params: text(data.params),
    result: kind === 'request' ? text(data.result) : undefined,
    feature: text(data.feature),
  }
}

/** The type names a type expression mentions: `Map<string, Foo[]> option` mentions `Map`, `string` and `Foo`. */
export function typeNames(expression: string | undefined): string[] {
  return expression ? (expression.match(/[A-Za-z_][\w.]*/gu) ?? []).filter(name => name !== 'option') : []
}

/** What one frame shows: every message in its band, and the payload types. */
export function buildSurface(model: ComparisonModel, side: Side): Surface {
  const messages: Message[] = []
  const types: PayloadType[] = []
  for (const row of model.entities) {
    const entity = shown(row, side)
    if (!entity) continue
    if (entity.kind === 'request' || entity.kind === 'notification') messages.push(messageOf(row, entity, side))
    else if (entity.kind === 'type') types.push({row, entity, name: text(dataOf(entity).name) ?? entity.label})
  }
  const ordered = bandsOf(messages)
  const sortedTypes = types.toSorted((a, b) => a.name.localeCompare(b.name) || a.row.id.localeCompare(b.row.id))
  const typesByName = new Map<string, PayloadType>()
  for (const type of sortedTypes) if (!typesByName.has(type.name)) typesByName.set(type.name, type)
  const carriers = new Map<string, string[]>()
  for (const message of messages) {
    for (const name of new Set([
      ...typeNames(message.params),
      ...typeNames(message.result),
      ...typeNames(text(dataOf(message.entity).carries)),
    ])) {
      const type = typesByName.get(name)
      if (type) carriers.set(type.row.id, [...(carriers.get(type.row.id) ?? []), message.method])
    }
  }
  return {
    custom: ordered.filter(band => band.custom),
    standard: ordered.filter(band => !band.custom),
    messages,
    types: sortedTypes,
    typesByName,
    carriers,
  }
}
