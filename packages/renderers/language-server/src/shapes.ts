import type {Entity} from '@githubnext/projections-schemas'
import {dataOf, isRecord, text, type Field} from './model.js'

/** A payload type's shape: its fields, or its union cases with theirs, or its enum values, by their JSON names. */
export interface Shape {
  form: string
  fields: Field[]
  cases: {name: string; fields: Field[]}[]
  values: string[]
}

function field(value: unknown): Field | undefined {
  if (!isRecord(value)) return undefined
  const name = text(value.name),
    type = text(value.type)
  return name !== undefined && type !== undefined ? {name, type, optional: value.optional === true} : undefined
}

const fieldList = (value: unknown): Field[] =>
  Array.isArray(value) ? value.map(field).filter((item): item is Field => item !== undefined) : []

export function shapeOf(entity: Entity): Shape {
  const data = dataOf(entity)
  const cases = Array.isArray(data.cases)
    ? data.cases.flatMap(value => {
        if (!isRecord(value)) return []
        const name = text(value.name)
        return name === undefined ? [] : [{name, fields: fieldList(value.fields)}]
      })
    : []
  const values = Array.isArray(data.values) ? data.values.filter((value): value is string => typeof value === 'string') : []
  return {form: text(data.form) ?? 'record', fields: fieldList(data.fields), cases, values}
}
