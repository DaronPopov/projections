// A contract list's items as code writes them, so a list that gained or lost items shows them rather than JSON.

import {isRecord, isStrings} from './contract-shapes.js'

/** A scalar as code writes it: a string quoted, anything else as itself. */
const scalarText = (value: unknown) => (typeof value === 'string' ? JSON.stringify(value) : String(value))

/**
 * A list item as code writes it, when it reads as one line: a string as itself, another scalar as code, and an object
 * of scalars (or lists of strings) as an object literal (`{ kind: "namespace", source: "server.ts" }`). Nothing for an
 * item nested deeper, which is only named.
 */
export function itemText(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (value === null || typeof value !== 'object') return scalarText(value)
  if (!isRecord(value)) return undefined
  const fields = Object.entries(value)
    // By key, so two items that differ only in key order read the same, as `sameValue` compares them.
    .toSorted(([a], [b]) => (a < b ? -1 : Number(a > b)))
    .map(([key, field]) => {
      if (isStrings(field)) return `${key}: [${field.map(scalarText).join(', ')}]`
      return field === null || typeof field !== 'object' ? `${key}: ${scalarText(field)}` : undefined
    })
  return fields.every(field => field !== undefined) ? `{ ${fields.join(', ')} }` : undefined
}

/** A list's items as code writes them (`itemText`), none when it is absent, or nothing when one doesn't read as a line. */
export function itemTexts(value: unknown): string[] | undefined {
  if (value === undefined) return []
  if (!Array.isArray(value)) return undefined
  const texts = value.map(itemText)
  return texts.every(text => text !== undefined) ? texts : undefined
}
