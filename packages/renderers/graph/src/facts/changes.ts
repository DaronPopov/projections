// What a modified card lists of its data changes in the diff.
import type {Entity} from '@githubnext/projections-schemas'
import {fieldLine, fieldLines, formatValue, leafChanges, type ComparisonModel, type FieldLine} from '@githubnext/projections-renderer-kit'
import {generatedPaths, type EntityChange} from '@githubnext/projections-renderer-sdk/presentation'
import {compactNumbers} from './numbers.js'

const isRecord = (value: unknown) => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Bulky fields a card names (`capability modules changed`) before it only counts the rest. */
const namedBulky = 2

/** A data field's name shaped like an identifier: letters and digits, words joined by case, `_` or `-`. */
const identifierShaped = /^[A-Za-z][\w-]*$/u

/**
 * A data field's name in plain words: an identifier-shaped name (`testTokens`, `test_tokens`) reads `test tokens`. Any
 * other name is already written for people or names something (`payload in Payment.API`), so it reads as written: its
 * case is never changed.
 */
export function fieldWords(field: string): string {
  if (!identifierShaped.test(field)) return field
  return field
    .replaceAll(/([a-z0-9])([A-Z])/gu, '$1 $2')
    .replaceAll(/([A-Z]+)([A-Z][a-z])/gu, '$1 $2')
    .replaceAll(/[_-]+/gu, ' ')
    .trim()
    .toLowerCase()
}

/** A JSON Pointer's segments, unescaped: `/data/methods/add~1x/basis` is `data`, `methods`, `add/x`, `basis`. */
const pointerSegments = (pointer: string) =>
  pointer
    .split('/')
    .slice(1)
    .map(segment => segment.replaceAll('~1', '/').replaceAll('~0', '~'))

/** A key after a path, as `leafChanges` joins them: `methods.add`, or the key alone at the top. */
const joinKey = (path: string, key: string) => (path ? `${path}.${key}` : key)

/** A value's member `key`, when it is an object or a list. */
const member = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null ? (Reflect.get(value, key) as unknown) : undefined

/**
 * A pointer under `/data/` as the path `leafChanges` names a place by in either version's `data`: keys joined by `.`,
 * an index into a list in brackets (`/data/methods/0/basis` is `methods[0].basis`).
 */
function placePath(segments: readonly string[], sides: readonly unknown[]): string {
  let path = ''
  let values = sides
  for (const segment of segments) {
    path = values.some(value => Array.isArray(value)) ? `${path}[${segment}]` : joinKey(path, segment)
    values = values.map(value => member(value, segment))
  }
  return path
}

/**
 * Where a modified row's generated values keep their basis (`summaryBasis`, `methods.add.basis`, as the extractions'
 * `volatile` declarations say, wildcards bound), as `leafChanges` paths: a basis's parts are hashes of the inputs, so the
 * card only names one that changed (`summary basis changed`), since the generated value's own change says why it was
 * regenerated.
 */
export function basisFields(model: Pick<ComparisonModel, 'before' | 'after'>, row: EntityChange<Entity>): string[] {
  const pointers = [...generatedPaths(model.before, row.before), ...generatedPaths(model.after, row.after)].map(found => found.basis)
  const paths = pointers.flatMap(pointer => {
    const [root, ...segments] = pointerSegments(pointer)
    return root === 'data' && segments.length > 0 ? [placePath(segments, [row.before?.data, row.after?.data])] : []
  })
  return [...new Set(paths)]
}

/** Whether a place's value holds a basis in `bases`: a whole method added or removed (`methods.add`) holds its basis. */
const holdsBasis = (key: string, bases: readonly string[]) =>
  bases.some(basis => basis.startsWith(`${key}.`) || basis.startsWith(`${key}[`))

/** A named place's change in words: `methods.add added` when only After has it, `removed` when only Before does. */
function placeWords(change: {key: string; before: unknown; after: unknown}): string {
  if (change.before === undefined) return `${change.key} added`
  if (change.after === undefined) return `${change.key} removed`
  return `${change.key} changed`
}

/** The basis in `bases` a place lies in (`methods.add.basis` holds `methods.add.basis.input`), if any. */
const basisOf = (key: string, bases: readonly string[]) =>
  bases.find(basis => key === basis || key.startsWith(`${basis}.`) || key.startsWith(`${basis}[`))

/**
 * A modified card's data changes in the diff, leaving out the fields in `shown`, which the card draws and marks itself
 * (its size, `40K → 48K`, and its badges, labels, highlights and tags, gained and lost). Each field is named in plain
 * words (`test tokens`), and numbers of a thousand or more read compactly in `locale` (`12K → 14K`), as precisely as it
 * takes to tell the two apart (`1.8T → 1.83T`). A list of strings, numbers or booleans shows the members it gained and
 * lost; another list, or an object, that changed in one or two places shows each place by its path with its old and new
 * values (`payload[5].type: string → number`, `payload.Payment.API: int OrderId`). An object that changed in more
 * places is too bulky for a card: the first two such fields are named (`capability modules changed`), any more counted
 * in one line after them (`2 more fields changed`), and the host's details show them. A generated value's basis in
 * `bases` (see `basisFields`) is only named however few of its places changed: a field that is one (`summary basis
 * changed`), or one place for a basis inside a field (`methods.add.basis changed`).
 */
export function cardChanges(
  row: EntityChange<Entity>,
  shown: readonly string[] = [],
  locale?: string,
  bases: readonly string[] = [],
): FieldLine[] {
  const lines = fieldLines(row, {exclude: shown})
  const bulky = (line: FieldLine) => [row.before, row.after].some(side => isRecord(side?.data?.[line.key]))
  // A number of a thousand or more reads compactly, as precisely as it takes to tell its two values apart.
  const large = (text: string | undefined): text is string =>
    text !== undefined && /^-?\d+(?:\.\d+)?$/u.test(text) && Math.abs(Number(text)) >= 1000
  const numbers = (line: FieldLine) => {
    const compact = compactNumbers([line.before, line.after].filter(large).map(Number), locale)
    const number = (text: string | undefined) => (large(text) ? compact(Number(text)) : text)
    return {before: number(line.before), after: number(line.after)}
  }
  const summary = (key: string): FieldLine => ({key, before: '', after: '', summary: true})
  const places = (line: FieldLine): FieldLine[] | undefined => {
    // A list of strings, numbers or booleans shows the members it gained and lost instead (see `listMembers`).
    if (line.members || bases.includes(line.key)) return undefined
    const [before, after] = [row.before?.data?.[line.key], row.after?.data?.[line.key]]
    const nested = (Array.isArray(before) && Array.isArray(after)) || (isRecord(before) && isRecord(after))
    const found = nested ? leafChanges(before, after, line.key) : []
    // A basis inside the field is one place, only named, and so is a place that holds one (a whole method added or
    // removed, its basis with it); the other places show their values.
    const holding = found.filter(change => basisOf(change.key, bases) === undefined && holdsBasis(change.key, bases))
    const own = found.filter(change => basisOf(change.key, bases) === undefined && !holdsBasis(change.key, bases))
    const named = [
      ...new Set([
        ...found.flatMap(change => basisOf(change.key, bases) ?? []).map(basis => `${basis} changed`),
        ...holding.map(placeWords),
      ]),
    ]
    // A place whose two values read the same (`"1"` and `1`) would hide its change, so the whole list shows instead.
    const legible = own.every(change => change.key !== line.key && formatValue(change.before) !== formatValue(change.after))
    const count = own.length + named.length
    if (count === 0 || count > namedBulky || !legible) return undefined
    return [...own.map(change => fieldLine(change.key, change.before, change.after)), ...named.map(words => summary(words))]
  }
  // An object changed in one or two places shows them, as a list does; one changed in more is only named.
  const placed = new Map(lines.map(line => [line, places(line)]))
  const plain = lines
    .filter(line => !bulky(line) || placed.get(line) !== undefined)
    .flatMap((line): FieldLine[] => {
      const changed = placed.get(line)
      if (changed !== undefined) return changed
      return [{...line, key: fieldWords(line.key), ...numbers(line), prose: true}]
    })
  const objects = lines.filter(line => bulky(line) && placed.get(line) === undefined)
  const named = objects.slice(0, objects.length > namedBulky ? namedBulky - 1 : namedBulky)
  const rest = objects.length - named.length
  return [
    ...plain,
    ...named.map(line => summary(`${fieldWords(line.key)} changed`)),
    ...(rest ? [summary(`${rest} ${plain.length || named.length ? 'more ' : ''}${rest === 1 ? 'field' : 'fields'} changed`)] : []),
  ]
}
