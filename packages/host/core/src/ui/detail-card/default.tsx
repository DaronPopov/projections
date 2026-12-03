// PROTOTYPE: the details surface's default when the renderer supplies no document. What changed comes first, as
// labelled before → after text; the rest of the item's fields wait behind a disclosure; references to other items
// (shown as connections) and empty values are left out; fields the domain schema types come before open data.
import {dataRules, type Entity, type Relationship} from '@githubnext/projections-schemas'
import {rowItems, type Row, type ViewSubject} from '../../model.js'
import type {RowDetails} from '../../details.js'
import {valueText} from '../../details/fields.js'
import {Prose} from '../prose.js'
import {cn} from '../lib/utils.js'
import {GeneratedList} from './generated.js'
import {heading, section} from './sections.js'
import {VariedList} from './values.js'
import {Marked} from './document.js'

/** `databaseType` as "Database type", `has_default` as "Has default". */
export function fieldLabel(key: string): string {
  const words = key
    .replaceAll(/[-_]+/gu, ' ')
    .replaceAll(/([a-z0-9])([A-Z])/gu, '$1 $2')
    .trim()
    .toLowerCase()
  return words ? `${words.charAt(0).toUpperCase()}${words.slice(1)}` : key
}

const empty = (value: unknown) =>
  value === undefined ||
  value === null ||
  value === '' ||
  (Array.isArray(value) && value.length === 0) ||
  (typeof value === 'object' && Object.keys(value).length === 0)

/** A value as short text: a list of plain values comma-separated, everything else as `valueText`. */
function shown(value: unknown): string | undefined {
  if (empty(value)) return undefined
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (Array.isArray(value) && value.every(item => typeof item !== 'object' || item === null)) return value.map(String).join(', ')
  return valueText(value)
}

interface DefaultField {
  key: string
  label: string
  was?: string
  now?: string
  changed: boolean
}

function schemaOf(subject: ViewSubject): string {
  return subject.mode === 'extraction' ? subject.extraction.schema : subject.after.schema
}

/** The item's fields, in the order the default shows them, without references and with change status. */
export function defaultFields(subject: ViewSubject, row: Row): DefaultField[] {
  const items = rowItems(subject, row)
  const before: Entity | Relationship | undefined = items.before[0]
  const after: Entity | Relationship | undefined = items.after[0]
  const ids = new Set<string>()
  for (const extraction of subject.mode === 'extraction' ? [subject.extraction] : [subject.before, subject.after]) {
    for (const entity of extraction.entities) ids.add(entity.id)
  }
  const schema = schemaOf(subject)
  const typed = dataRules
    .filter(
      rule =>
        rule.schema === schema &&
        rule.collection === row.collection &&
        (!('kinds' in rule) || (rule.kinds as readonly string[]).includes(row.kind)),
    )
    .flatMap(rule => Object.keys(rule.fields))
  const keys = [...new Set([...Object.keys(after?.data ?? {}), ...Object.keys(before?.data ?? {})])]
  const rank = (key: string) => (typed.includes(key) ? typed.indexOf(key) : typed.length)
  const ordered = keys.toSorted((a, b) => rank(a) - rank(b))
  const comparing = subject.mode === 'comparison' && before !== undefined && after !== undefined
  return ordered.flatMap(key => {
    const a = before?.data?.[key]
    const b = after?.data?.[key]
    const reference = [a, b].some(value => typeof value === 'string' && ids.has(value))
    if (reference) return []
    const now = shown(b ?? (after ? undefined : a))
    const was = comparing ? shown(a) : undefined
    const changed = comparing && valueText(a) !== valueText(b)
    if (!changed && (now === undefined || now === row.label)) return []
    return [{key, label: fieldLabel(key), ...(was === undefined ? {} : {was}), ...(now === undefined ? {} : {now}), changed}]
  })
}

function FieldList({fields, label}: {fields: readonly DefaultField[]; label: string}) {
  return (
    <dl className="ph-default-fields pj:grid pj:grid-cols-[minmax(5.5rem,auto)_1fr] pj:gap-x-3 pj:gap-y-1.5 pj:text-xs" aria-label={label}>
      {fields.map(field => (
        <div key={field.key} className="pj:contents" data-field={field.key}>
          <dt className="pj:text-muted-foreground">{field.label}</dt>
          <dd className="pj:min-w-0 pj:break-words">
            {field.changed ? (
              field.now === undefined ? (
                <Marked change="removed" mono>
                  {field.was ?? 'none'}
                </Marked>
              ) : (
                <Marked change={field.was === undefined ? 'added' : 'modified'} was={field.was} mono>
                  {field.now}
                </Marked>
              )
            ) : (
              <span className="pj:font-mono pj:text-[0.92em]">{field.now}</span>
            )}
          </dd>
        </div>
      ))}
    </dl>
  )
}

/**
 * The default details for an item: the comparator's summary and classification, then what changed (a modified item's
 * changed fields, before → after), then its other fields behind a disclosure. An item that arrived or left shows its
 * fields plainly: the card's header already says Added or Removed, and only the innermost change carries a hue.
 */
export function DefaultDetails({subject, row, details, id}: {subject: ViewSubject; row: Row; details: RowDetails; id: string}) {
  const fields = defaultFields(subject, row)
  const changed = fields.filter(field => field.changed)
  const rest = fields.filter(field => !field.changed)
  const modified = row.status === 'modified'
  const lead = modified ? changed : []
  const others = modified ? rest : fields.map(field => ({...field, changed: false}))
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
      {lead.length > 0 && <FieldList fields={lead} label="Changed fields" />}
      {modified && lead.length === 0 && <p className="pj:text-xs pj:text-muted-foreground">No field changed; see where in the code.</p>}
      {others.length > 0 &&
        (modified ? (
          <details className="ph-default-rest pj:text-xs">
            <summary className="pj:cursor-pointer pj:text-muted-foreground pj:focus-visible:outline-hidden pj:focus-visible:ring-1 pj:focus-visible:ring-ring">
              {others.length} unchanged {others.length === 1 ? 'field' : 'fields'}
            </summary>
            <div className="pj:pt-1.5">
              <FieldList fields={others} label="Unchanged fields" />
            </div>
          </details>
        ) : (
          <FieldList fields={others} label="Fields" />
        ))}
      <VariedList varied={details.varied} />
    </section>
  )
}
