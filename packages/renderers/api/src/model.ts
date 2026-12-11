import type {Entity} from '@githubnext/projections-schemas'
import {compareIds, sameValue, type ComparisonModel, type Folded} from '@githubnext/projections-renderer-kit'
import type {EntityChange} from '@githubnext/projections-renderer-sdk/presentation'
import type {RendererKind} from '@githubnext/projections-renderer-sdk/protocol'
import type {Side} from './signature.js'
export {comparisonNames, qualifiedNames, readableId} from './names.js'
export {declarationLimit, compactRows} from './constants.js'

/** Declarations one revision exports, in its own ID order, so each side lists exactly what its extraction alone would. */
export function revisionRows(model: ComparisonModel, side: Side): EntityChange<Entity>[] {
  return model.entities.filter(row => row[side]).toSorted((a, b) => compareIds(a[side]!.id, b[side]!.id))
}

/** Every declaration of a comparison, removed ones included, in ID order. */
export function comparisonRows(model: ComparisonModel): EntityChange<Entity>[] {
  return model.entities.toSorted((a, b) => compareIds(a.id, b.id))
}

/**
 * What declarations are called in a fold or notice: the definition's noun for their kind
 * (`presentation.kinds.<kind>.noun`) when they all have the same one, as the summary bar counts them; otherwise
 * "declaration". Singular for one.
 */
export function declarationNoun(entities: readonly Entity[], kinds: Record<string, RendererKind> | undefined, count: number): string {
  const nounOf = (entity: Entity) => (kinds && Object.hasOwn(kinds, entity.kind) ? kinds[entity.kind]?.noun : undefined)
  // Kinds can name the same noun separately, so nouns compare by their words.
  const words = new Set(entities.map(entity => JSON.stringify(nounOf(entity) ?? null)))
  const noun = entities[0] && nounOf(entities[0])
  const named = words.size === 1 && noun ? noun : {singular: 'declaration', plural: 'declarations'}
  return count === 1 ? named.singular : named.plural
}

/** One `data` value that differs between two versions of a declaration, nested objects named by dotted path. */
export interface DataChange {
  path: string
  before: unknown
  after: unknown
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * One of a declaration's attributes (`data.attributes`): what its contract says beside its signature, a name and a
 * value (`security` `petstore_auth(read:pets)`). A quiet one (a type's `format` or `pattern`) is drawn with less
 * emphasis, so a change to it doesn't dominate its row.
 */
export interface Attribute {
  name: string
  value: string
  quiet: boolean
}

/** A declaration's attributes, in order: the well-formed items of `data.attributes`, each name once. */
export function attributesOf(entity: Entity | undefined): Attribute[] {
  const items = entity?.data?.attributes
  if (!Array.isArray(items)) return []
  const seen = new Set<string>()
  return items.flatMap(item => {
    if (!isRecord(item) || typeof item.name !== 'string' || typeof item.value !== 'string' || seen.has(item.name)) return []
    seen.add(item.name)
    return [{name: item.name, value: item.value, quiet: item.quiet === true}]
  })
}

/** An attribute in a comparison: in both revisions (its value the same or changed), or only in one. */
export interface AttributeChange {
  name: string
  quiet: boolean
  status: 'unchanged' | 'modified' | 'added' | 'removed'
  before?: string
  after?: string
}

/** Two revisions' attributes by name: After's in its order, then those only Before has, in its. */
export function attributeChanges(before: Entity | undefined, after: Entity | undefined): AttributeChange[] {
  const was = new Map(attributesOf(before).map(attribute => [attribute.name, attribute]))
  const now = attributesOf(after)
  const changes: AttributeChange[] = now.map(({name, value, quiet}) => {
    const previous = was.get(name)
    if (!previous) return {name, quiet, status: before ? 'added' : 'unchanged', after: value}
    return {name, quiet, status: previous.value === value ? 'unchanged' : 'modified', before: previous.value, after: value}
  })
  const names = new Set(now.map(attribute => attribute.name))
  for (const {name, value, quiet} of was.values()) {
    if (!names.has(name)) changes.push({name, quiet, status: after ? 'removed' : 'unchanged', before: value})
  }
  return changes
}

/**
 * What changed in a modified declaration's `data` besides its signature and attributes, which the row draws itself: every other field
 * (a `description`), and the `contract` facts too when the signature is the same, since then nothing else shows the
 * change (an attribute added, `contract.attributes`). Nested objects are compared field by field, in path order.
 */
export function dataChanges(before: Entity, after: Entity): DataChange[] {
  const signatureChanged = !sameValue(before.data?.signature, after.data?.signature)
  const changes: DataChange[] = []
  const walk = (path: string, a: unknown, b: unknown) => {
    if (sameValue(a, b)) return
    if (isRecord(a) && isRecord(b)) {
      for (const key of [...new Set([...Object.keys(a), ...Object.keys(b)])].toSorted()) walk(`${path}.${key}`, a[key], b[key])
    } else changes.push({path, before: a, after: b})
  }
  const a = before.data ?? {},
    b = after.data ?? {}
  for (const key of [...new Set([...Object.keys(a), ...Object.keys(b)])].toSorted()) {
    // The row draws its signature and its attributes itself.
    if (key === 'signature' || key === 'attributes' || (key === 'contract' && signatureChanged)) continue
    walk(key, a[key], b[key])
  }
  return changes
}

/**
 * A folded list drawn with at most `limit` declarations: entries in order until the limit, counting a fold's opened run
 * and any declaration outside a fold; then only the declarations `keep` keeps (the changes and what contains them),
 * however many. Also how many it draws and would draw.
 */
export function limitEntries<T>(
  entries: readonly Folded<T>[],
  limit: number,
  keep: (item: T) => boolean = () => false,
): {entries: Folded<T>[]; drawn: number; total: number} {
  const kept: Folded<T>[] = []
  let drawn = 0,
    total = 0
  for (const entry of entries) {
    if (entry.type !== 'item') {
      if (drawn < limit) kept.push(entry)
      continue
    }
    total++
    if (drawn >= limit && !keep(entry.item)) continue
    kept.push(entry)
    drawn++
  }
  return {entries: kept, drawn, total}
}
