// What changed in a modified declaration's `data` besides its signature and attributes, which its row draws itself.

import type {Entity} from '@githubnext/projections-schemas'
import {sameValue} from '@githubnext/projections-renderer-kit'
import {contractChanges} from './contract-changes.js'
import {isRecord, readableValue} from './contract-shapes.js'

/**
 * One `data` value that differs between two versions of a declaration, nested objects named by dotted path, or a
 * contract fact named in the renderer's own terms (`parameter runtime · union member`). A value absent from one side
 * was added or removed. `details` instead lists the contract's fields that changed but can't be shown as values (`path`
 * is then `contract`), so they are named rather than drawn as JSON.
 */
export interface DataChange {
  path: string
  before: unknown
  after: unknown
  details?: string[]
}

/** Whether a value is an object of fields, or absent: an object only one side has is compared with an empty one, field by field. */
const record = (value: unknown): value is Record<string, unknown> | undefined => value === undefined || isRecord(value)

/**
 * What changed in a modified declaration's `data` besides its signature and attributes, which the row draws itself: every other field
 * (a `description`), and the `contract` facts too when the signature is the same, since then nothing else shows the
 * change (an attribute added, `contract.attributes`; a union a parameter's alias names gaining a member,
 * `contract.signatures`). Nested objects are compared field by field, in path order, an object only one side has (a
 * contract added whole) against an empty one. Structured contract fields are told
 * apart fact by fact (`contractChanges`); any other contract value that isn't a scalar or a list of strings is only named, in one
 * last `contract` change's `details`, never drawn as JSON.
 */
export function dataChanges(before: Entity, after: Entity): DataChange[] {
  const signatureChanged = !sameValue(before.data?.signature, after.data?.signature)
  const changes: DataChange[] = []
  const details: string[] = []
  const walk = (path: string, a: unknown, b: unknown) => {
    if (sameValue(a, b)) return
    const field = path.startsWith('contract.') ? path.slice('contract.'.length) : undefined
    const facts = field === undefined ? [] : contractChanges(field, a, b)
    if (facts.length) changes.push(...facts)
    else if (record(a) && record(b)) {
      const [x, y] = [a ?? {}, b ?? {}]
      for (const key of [...new Set([...Object.keys(x), ...Object.keys(y)])].toSorted()) walk(`${path}.${key}`, x[key], y[key])
    } else if (field !== undefined && !(readableValue(a) && readableValue(b))) details.push(field)
    else changes.push({path, before: a, after: b})
  }
  const a = before.data ?? {},
    b = after.data ?? {}
  for (const key of [...new Set([...Object.keys(a), ...Object.keys(b)])].toSorted()) {
    // The row draws its signature and its attributes itself.
    if (key === 'signature' || key === 'attributes' || (key === 'contract' && signatureChanged)) continue
    walk(key, a[key], b[key])
  }
  if (details.length) changes.push({path: 'contract', before: undefined, after: undefined, details})
  return changes
}
