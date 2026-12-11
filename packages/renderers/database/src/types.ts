import type {DataOf, Entity} from '@githubnext/projections-schemas'
import type {EntityChange} from '@githubnext/projections-renderer-sdk/presentation'

/** A column's typed data, which the engine guarantees for every `database/v0` column; other kinds have none. */
function columnData(entity: Entity): DataOf<'database/v0', 'entities', 'column'> | undefined {
  return entity.kind === 'column' ? (entity.data as DataOf<'database/v0', 'entities', 'column'>) : undefined
}

/** What a list column's type ends in, as Prisma and PostgreSQL write it: `String[]`, `varchar(200)[]`. */
const LIST_SUFFIX = '[]'

/** What a nullable column's shown type ends in, after any list suffix: `varchar(200)?`. */
const NULLABLE_SUFFIX = '?'

/** Whether a column holds a list of its type's values (`data.list`), such as Prisma's `String[]`. */
const isList = (entity: Entity) => columnData(entity)?.list === true

/**
 * The most specific type a column states: its native database type
 * (`data.databaseType`, such as `varchar(200)`) when the extractor knows it,
 * otherwise `data.type`. A list column ends in `[]`, and a nullable one in `?`.
 */
export function columnType(entity: Entity): string {
  return `${baseType(entity)}${columnData(entity)?.nullable ? NULLABLE_SUFFIX : ''}`
}

/**
 * A column's shown type without its nullability: `databaseType`, otherwise `type`, ending in `[]` when it holds a list.
 * A list is part of the type (`String` and `String[]` are different types), so becoming or stopping being one is a
 * type change.
 */
export function baseType(entity: Entity): string {
  const data = columnData(entity)
  if (!data) return ''
  const type = (data.databaseType ?? '') || data.type
  return isList(entity) ? `${type}${LIST_SUFFIX}` : type
}

/** The declared type behind a shown native type (`CharField` behind `varchar(200)`, `String[]` behind `text[]`), when they differ. */
export function declaredType(entity: Entity): string | undefined {
  const data = columnData(entity)
  if (!data?.databaseType || data.type === data.databaseType) return undefined
  return isList(entity) ? `${data.type}${LIST_SUFFIX}` : data.type
}

/** A column's type change in words, for titles and assistive technology: `type varchar(120) to varchar(200)`. */
export function typeChange(change: EntityChange<Entity>): string | undefined {
  if (!change.before || !change.after) return undefined
  const from = columnType(change.before),
    to = columnType(change.after)
  return from === to ? undefined : `type ${from} to ${to}`
}
