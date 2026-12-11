import type {Entity} from '@githubnext/projections-schemas'
import type {EntityChange} from '@githubnext/projections-renderer-sdk/presentation'
import {fieldChanges, fieldStatus, sameValue} from './fields.js'
import {formatChange, formatValue, listMembers, type ListMembers} from './values.js'

export {formatChange, formatValue, listChange, listMembers, listSigns, type ListChange, type ListItem, type ListMembers} from './values.js'

/** One field change as text, for drawing inline (see `ValueChange` and GraphCanvas `changedFields`). */
export interface FieldLine {
  /** The field's name, or a leaf's path within an object field (`hardwareProfile.vmSize`, `ingress[0].from_port`). */
  key: string
  /**
   * The Before value as written (`formatValue`); `undefined` when only After has the field, which it then shows as
   * added (see `fieldStatus`).
   */
  before?: string | undefined
  /**
   * The After value as written (`formatValue`); `undefined` when only Before has the field, which it then shows as
   * removed (see `fieldStatus`).
   */
  after?: string | undefined
  /**
   * The line only says something changed, in words (`key`, such as `2 other fields changed`), without values: for
   * changes too bulky for a card, which the host's details show.
   */
  summary?: true
  /**
   * The field a summary line names, as written (`payload`, `methods.add.basis`): drawn in the code font before the
   * line's words in `key` (`changed`), so the line reads `payload changed`.
   */
  field?: string
  /** `key` is in plain words (`test tokens`), drawn as human text rather than as the field's identifier. */
  prose?: true
  /**
   * A list's change as the members it gained and lost (see `listMembers`), each as written: drawn as those members
   * rather than the two lists whole, where one changed item hides among the rest.
   */
  members?: ListMembers
  /**
   * The items whose change the line shows, when they aren't the card it is drawn on: a relationship into the card (see
   * `GraphCanvasProps.changedRelationshipFields`). Its values are marked as theirs (the SDK's `changedValueOf`).
   */
  of?: readonly string[]
}

/**
 * One field's change as a line (see `FieldLine`), the field presence rule applied (`fieldStatus`): a field only one
 * revision has is added or removed, its one value written and the absent side `undefined`, and a list of strings,
 * numbers or booleans it gained or lost whole lists every member as added or removed (`listMembers`); a field both have
 * is modified, its two values written apart (`formatChange`) with the members its list gained and lost.
 */
export function fieldLine(key: string, before: unknown, after: unknown): FieldLine {
  const status = fieldStatus(before, after)
  if (status === 'added') {
    const members = listMembers([], after)
    return {key, after: formatValue(after), ...(members ? {members} : {})}
  }
  if (status === 'removed') {
    const members = listMembers(before, [])
    return {key, before: formatValue(before), ...(members ? {members} : {})}
  }
  const members = listMembers(before, after)
  return {key, ...formatChange(before, after), ...(members ? {members} : {})}
}

/** A line's values by how its field changed (`fieldStatus`): the one value an added or removed field has, or both. */
export type FieldLineValues = {status: 'added' | 'removed'; value: string} | {status: 'modified'; before: string; after: string}

/** A line's values by how its field changed (see `FieldLineValues`), read from the sides it has. */
export function fieldLineValues(line: Pick<FieldLine, 'before' | 'after'>): FieldLineValues {
  const {before, after} = line
  if (before === undefined) return {status: 'added', value: after ?? ''}
  if (after === undefined) return {status: 'removed', value: before}
  return {status: 'modified', before, after}
}

/**
 * A line's change in words, for an accessible name: `version 1.6 to 1.7`, `aliases localLink added` or
 * `indirect true removed`; a summary line is its words alone, after the field it names (`payload changed`).
 */
export function fieldLineWords(line: FieldLine): string {
  if (line.summary) return line.field === undefined ? line.key : `${line.field} ${line.key}`
  const values = fieldLineValues(line)
  if (values.status === 'modified') return `${line.key} ${values.before} to ${values.after}`
  return `${line.key} ${values.value} ${values.status}`
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * What differs between two values, down to the leaves: objects by key
 * (`hardwareProfile.vmSize`) and arrays of the same length by index
 * (`ingress[0].from_port`), in key order; anything else, or arrays whose
 * length changed, whole.
 */
export function leafChanges(a: unknown, b: unknown, path: string): {key: string; before: unknown; after: unknown}[] {
  if (sameValue(a, b)) return []
  if (isRecord(a) && isRecord(b)) {
    return [...new Set([...Object.keys(a), ...Object.keys(b)])]
      .toSorted()
      .flatMap(key => leafChanges(a[key], b[key], path ? `${path}.${key}` : key))
  }
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length && path) {
    return a.flatMap((value, index) => leafChanges(value, b[index], `${path}[${index}]`))
  }
  return [{key: path, before: a, after: b}]
}

/**
 * Field changes between two versions as text lines (see `fieldChanges`),
 * `data` fields only unless `fields` names others, each one added, removed or
 * modified (`fieldLine`): values verbatim (`formatValue`), and a list of
 * strings, numbers or booleans with the members it gained and lost
 * (`listMembers`). Pass `object` to compare the fields of one object-valued
 * `data` field instead, such as a resource's `values`, down to the leaves
 * that changed (see `leafChanges`), so a nested setting reads as its own path
 * (`properties.hardwareProfile.vmSize`) rather than the whole object twice.
 */
export function fieldLines(
  row: EntityChange<Entity>,
  options: {fields?: readonly string[]; exclude?: readonly string[]; object?: string} = {},
): FieldLine[] {
  const {before, after} = row
  if (!before || !after) return []
  const exclude = new Set(options.exclude ?? [])
  if (options.object) {
    const of = (entity: Entity) => {
      const value = entity.data?.[options.object!]
      return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
    }
    return leafChanges(of(before), of(after), '')
      .filter(change => !exclude.has(change.key.split(/[.[]/u)[0]!))
      .map(change => fieldLine(change.key, change.before, change.after))
  }
  // Only `data` fields unless `fields` names the entity's own: a `data.label` stays a field, never the entity's label.
  const compared = options.fields
    ? {fields: options.fields}
    : {data: [...new Set([...Object.keys(before.data ?? {}), ...Object.keys(after.data ?? {})])].toSorted()}
  return fieldChanges(before, after, compared)
    .filter(change => !exclude.has(change.key))
    .map(change => fieldLine(change.key, change.before, change.after))
}
