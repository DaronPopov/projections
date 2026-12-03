// PROTOTYPE: the details surface's default when the projection supplies no document. What changed comes first, as
// labelled before → after text ("not set" for a side without a value), beside the fields the domain schema requires;
// references to other items (shown as connections), empty values and nested values stay in Raw data.
import {dataRules, type Entity, type FieldRule, type Relationship} from '@githubnext/projections-schemas'
import {rowItems, type Row, type ViewSubject} from '../../model.js'
import type {RowDetails} from '../../details.js'
import {valueText} from '../../details/fields.js'
import {Prose} from '../prose.js'
import {cn} from '../lib/utils.js'
import {GeneratedList} from './generated.js'
import {heading, section} from './sections.js'
import {VariedList} from './values.js'

/** `databaseType` as "Database type", `has_default` as "Has default". */
export function fieldLabel(key: string): string {
  const words = key
    .replaceAll(/[-_]+/gu, ' ')
    .replaceAll(/([a-z0-9])([A-Z])/gu, '$1 $2')
    .trim()
    .toLowerCase()
  return words ? `${words.charAt(0).toUpperCase()}${words.slice(1)}` : key
}

type Scalar = string | number | boolean
const isScalar = (value: unknown): value is Scalar => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
const isEmpty = (value: unknown) =>
  value === undefined ||
  value === null ||
  value === '' ||
  (Array.isArray(value) && value.length === 0) ||
  (typeof value === 'object' && Object.keys(value).length === 0)
const scalarText = (value: Scalar) => (typeof value === 'boolean' ? (value ? 'Yes' : 'No') : String(value))

/**
 * A value as short readable text: a scalar as written (booleans as Yes and No), a list of scalars comma-separated, an
 * object of scalars as `name: value` pairs. Anything nested is `structured`: the card leaves it to Raw data rather than
 * print JSON.
 */
export function readable(value: unknown): {text?: string; structured?: true} {
  if (isEmpty(value)) return {}
  if (isScalar(value)) return {text: scalarText(value)}
  if (Array.isArray(value)) return value.every(isScalar) ? {text: value.map(scalarText).join(', ')} : {structured: true}
  if (typeof value !== 'object' || value === null) return {structured: true}
  const pairs: string[] = []
  for (const [key, item] of Object.entries(value)) {
    if (isEmpty(item)) continue
    if (!isScalar(item)) return {structured: true}
    pairs.push(`${key}: ${scalarText(item)}`)
  }
  return {text: pairs.join(', ')}
}

interface DefaultField {
  key: string
  label: string
  was?: string
  now?: string
  changed: boolean
  /** A nested value: said to have changed, its values left to Raw data. */
  structured: boolean
  /** An unchanged field the domain schema requires, kept beside the changes as context (a column's `type`). */
  context: boolean
}

function schemaOf(subject: ViewSubject): string {
  return subject.mode === 'extraction' ? subject.extraction.schema : subject.after.schema
}

/** The data fields the domain schema types for this row, in its order, and which of them it requires. */
function typedFields(subject: ViewSubject, row: Row): {order: string[]; required: Set<string>} {
  const schema = schemaOf(subject)
  const rules = dataRules.filter(
    rule =>
      rule.schema === schema &&
      rule.collection === row.collection &&
      (!('kinds' in rule) || (rule.kinds as readonly string[]).includes(row.kind)),
  )
  const order: string[] = []
  const required = new Set<string>()
  for (const rule of rules) {
    const fields: Readonly<Record<string, FieldRule>> = rule.fields
    for (const [key, field] of Object.entries(fields)) {
      order.push(key)
      if (field.required === true) required.add(key)
    }
  }
  return {order, required}
}

/** The item's fields in the order the default shows them, without references, with their change. */
export function defaultFields(subject: ViewSubject, row: Row): DefaultField[] {
  const items = rowItems(subject, row)
  const before: Entity | Relationship | undefined = items.before[0]
  const after: Entity | Relationship | undefined = items.after[0]
  const ids = new Set<string>()
  for (const extraction of subject.mode === 'extraction' ? [subject.extraction] : [subject.before, subject.after]) {
    for (const entity of extraction.entities) ids.add(entity.id)
  }
  const typed = typedFields(subject, row)
  const keys = [...new Set([...Object.keys(after?.data ?? {}), ...Object.keys(before?.data ?? {})])]
  const rank = (key: string) => (typed.order.includes(key) ? typed.order.indexOf(key) : typed.order.length)
  const comparing = subject.mode === 'comparison' && before !== undefined && after !== undefined
  return keys
    .toSorted((a, b) => rank(a) - rank(b))
    .flatMap(key => {
      const a = before?.data?.[key]
      const b = after?.data?.[key]
      if ([a, b].some(value => typeof value === 'string' && ids.has(value))) return []
      const now = readable(after ? b : a)
      const was = comparing ? readable(a) : {}
      const changed = comparing && valueText(a) !== valueText(b)
      const structured = Boolean(now.structured ?? was.structured)
      if (!changed && (structured || now.text === undefined || now.text === row.label)) return []
      return [
        {
          key,
          label: fieldLabel(key),
          ...(was.text === undefined ? {} : {was: was.text}),
          ...(now.text === undefined ? {} : {now: now.text}),
          changed,
          structured,
          context: !changed && typed.required.has(key),
        },
      ]
    })
}

const notSet = <span className="pj:text-muted-foreground">not set</span>
const arrow = (
  <span aria-hidden="true" className="pj:px-1 pj:text-muted-foreground">
    →
  </span>
)

/** A field's value: plain, or its change before → after, with "not set" for a side that has none. */
function FieldValue({field}: {field: DefaultField}) {
  const mono = 'pj:font-mono pj:text-[0.92em]'
  if (!field.changed) return <span className={mono}>{field.now}</span>
  if (field.structured) {
    return (
      <span className="pj:text-muted-foreground">
        <span className="pj:text-modified">Changed</span>, in Raw data
      </span>
    )
  }
  return (
    <span data-change={field.was === undefined ? 'added' : field.now === undefined ? 'removed' : 'modified'}>
      {field.was === undefined ? (
        <>
          {notSet}
          <span className="pj:sr-only">, now</span>
        </>
      ) : (
        <del className={cn('pj:text-removed', mono)}>
          <span className="pj:sr-only">was </span>
          {field.was}
        </del>
      )}
      {arrow}
      {field.now === undefined ? (
        notSet
      ) : (
        <ins className={cn('pj:text-added pj:no-underline', mono)}>
          {field.was === undefined ? '' : <span className="pj:sr-only">, now </span>}
          {field.now}
        </ins>
      )}
    </span>
  )
}

function FieldList({fields, label}: {fields: readonly DefaultField[]; label: string}) {
  return (
    <dl className="ph-default-fields pj:grid pj:grid-cols-[minmax(5.5rem,auto)_1fr] pj:gap-x-3 pj:gap-y-1.5 pj:text-xs" aria-label={label}>
      {fields.map(field => (
        <div key={field.key} className="pj:contents" data-field={field.key} data-changed={field.changed || undefined}>
          <dt className="pj:text-muted-foreground">{field.label}</dt>
          <dd className="pj:min-w-0 pj:break-words">
            <FieldValue field={field} />
          </dd>
        </div>
      ))}
    </dl>
  )
}

/**
 * The default details for an item: the comparator's summary and classification, then for a modified item its changed
 * fields (before → after) beside the fields its schema requires; for an item that arrived or left, or one extraction,
 * its readable fields plainly (the header already says Added or Removed, and only the innermost change carries a hue).
 */
export function DefaultDetails({subject, row, details, id}: {subject: ViewSubject; row: Row; details: RowDetails; id: string}) {
  const modified = row.status === 'modified'
  const all = defaultFields(subject, row)
  // A modified item: what changed, with the fields its schema requires as context; everything else is in Raw data.
  const fields = modified ? all.filter(field => field.changed || field.context) : all
  return (
    <section className={cn('ph-default-details', section, 'pj:gap-2')} aria-labelledby={`${id}-default`}>
      <h4 id={`${id}-default`} className={heading}>
        {modified ? 'What changed' : 'Details'}
      </h4>
      {details.summary && (
        <p className="pj:text-xs pj:text-muted-foreground">
          <Prose>{details.summary}</Prose>
        </p>
      )}
      {details.tags.length > 0 && <p className="pj:text-xs pj:text-muted-foreground">{details.tags.join(' · ')}</p>}
      <GeneratedList generated={details.generated} />
      {fields.length > 0 && <FieldList fields={fields} label={modified ? 'Changed fields' : 'Fields'} />}
      {modified && !all.some(field => field.changed) && (
        <p className="pj:text-xs pj:text-muted-foreground">No field changed; see where in the code.</p>
      )}
      <VariedList varied={details.varied} />
    </section>
  )
}
