// What else changed in a changed declaration, listed under its signature: each changed field, old value before new.

import {Fragment, useMemo} from 'react'
import type {Entity} from '@githubnext/projections-schemas'
import {identifier, type EntityChange} from '@githubnext/projections-renderer-sdk/presentation'
import {BreakableText, Code, Fact, Facts, Text} from '@githubnext/projections-renderer-kit/react'
import {dataChanges} from './model.js'
import {dataChangeLimit} from './constants.js'

/** The `data` fields that hold words (a description, why a path is computed); every other field holds code. */
const proseFields = new Set([
  'description',
  'summary',
  'title',
  'reason',
  'deprecated',
  'notes',
  'comment',
  'documentation',
  'docs',
  'tags',
])

/**
 * Whether a changed field's value is code, set in monospace: a declaration's data is code (its contract, a route's
 * options and pipelines, a module), but for the fields that hold words.
 */
export function fieldIsCode(path: string): boolean {
  return path.startsWith('contract.') || !proseFields.has(path.slice(path.lastIndexOf('.') + 1))
}

/**
 * A changed value as text: a nonempty string, number or boolean as itself, a nonempty list of strings joined, anything
 * else (null, an empty string or list, an object) as JSON, so it still reads; nothing only for a side without the field.
 */
function valueText(value: unknown): string | undefined {
  if (value === undefined) return undefined
  if ((typeof value === 'string' && value !== '') || typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value) && value.length && value.every(item => typeof item === 'string')) return value.join(', ')
  return JSON.stringify(value)
}

/**
 * One field's old value struck through, an arrow, then its new value, as the kit's `ValueChange variant="text"` draws
 * them. They are marked as parts of the row's change (`data-change-hue`), like the signature's runs. The kit marks its
 * values as changed items (`data-change`), and the kit's nesting rule would then draw the row as one holding changes, with
 * a neutral edge and band.
 */
function FieldChange({before, after, code}: {before: string | undefined; after: string | undefined; code: boolean}) {
  const label = code ? identifier : {}
  return (
    <span className="pk-value-change" data-variant="text">
      {before !== undefined && (
        <del className="pk-value-mark" data-change-hue="removed">
          <span className="sr-only">was </span>
          <span {...label}>{code ? <BreakableText text={before} /> : before}</span>
        </del>
      )}
      {before !== undefined && after !== undefined && (
        <span className="pk-value-arrow" aria-hidden="true">
          →
        </span>
      )}
      {after !== undefined && (
        <ins className="pk-value-mark" data-change-hue="added">
          <span className="sr-only">{before !== undefined ? ', now ' : 'now '}</span>
          <span {...label}>{code ? <BreakableText text={after} /> : after}</span>
        </ins>
      )}
    </span>
  )
}

/**
 * What else changed in a changed declaration, under its signature: each changed `data` field (`dataChanges`) as its
 * path and its old value struck through before the new one, so a change the signature doesn't show (a description, an
 * attribute, a union its parameter's alias names gaining a member) is still visible. Contract fields that can't be shown
 * as values are named in one `contract` fact (`details changed: supertypes`). Its colours follow the row's `emphasis`;
 * an unchanged row (whose values may differ within a volatile tolerance) lists nothing.
 */
export function DataChanges({row, emphasis}: {row: EntityChange<Entity>; emphasis: number}) {
  const {before, after, status} = row
  const changes = useMemo(() => (before && after && status !== 'unchanged' ? dataChanges(before, after) : []), [before, after, status])
  if (!changes.length) return null
  const more = changes.length - dataChangeLimit
  return (
    <>
      <Facts labelFont="code" label="Other changes" className="api-data-changes">
        {changes.slice(0, more > 1 ? dataChangeLimit : changes.length).map(change => (
          // A path can name several changes (two union members gained), each listed once.
          <Fact key={JSON.stringify([change.path, change.before, change.after, change.details])} label={change.path} emphasis={emphasis}>
            {change.details ? (
              <Text variant="meta">
                details changed:{' '}
                {change.details.map((path, index) => (
                  <Fragment key={path}>
                    {index > 0 && ', '}
                    <Code>{path}</Code>
                  </Fragment>
                ))}
              </Text>
            ) : (
              <FieldChange code={fieldIsCode(change.path)} before={valueText(change.before)} after={valueText(change.after)} />
            )}
          </Fact>
        ))}
      </Facts>
      {more > 1 && (
        <Text variant="meta" as="p">
          and {more} more changed fields
        </Text>
      )}
    </>
  )
}
