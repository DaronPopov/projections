import {useMemo, type ReactNode} from 'react'
import type {Entity} from '@githubnext/projections-schemas'
import {changedValue, identifier, type EntityChange} from '@githubnext/projections-renderer-sdk/presentation'
import {classifyChange, type ChangeClassification} from '@githubnext/projections-renderer-kit'
import {BreakableText, Fact, Facts, Text} from '@githubnext/projections-renderer-kit/react'
import {dataChanges} from './model.js'
import {Marked, Plain, Segments} from './runs.js'
import {signatureLayout, signatureOf, signatureSegments, signatureTokens, type Side} from './signature.js'
import {dataChangeLimit} from './constants.js'

type Tone = Exclude<ChangeClassification, 'unchanged'>
const toneMarks: Partial<Record<Tone, string>> = {added: '+', removed: '−'}
/** A line's change hue; a removed or added line is the old or new signature, what changed in the item. */
const toneAttributes: Record<Tone, Record<string, string>> = {
  added: {'data-change-hue': 'added', ...changedValue},
  removed: {'data-change-hue': 'removed', ...changedValue},
  modified: {'data-change-hue': 'modified'},
  renamed: {'data-change-hue': 'renamed'},
}

/**
 * One signature line; a diff's added or removed line carries a `+` or `−` marker in its gutter. It wraps only between
 * words and separators (the kit's `BreakableText`), never inside a name.
 */
function Line({tone, signed = true, children}: {tone?: Tone | undefined; signed?: boolean; children: ReactNode}) {
  const mark = signed && tone ? toneMarks[tone] : undefined
  return (
    <pre className={`api-signature pk-label${tone ? ` ${tone}` : ''}`} {...(tone ? toneAttributes[tone] : {})} {...identifier}>
      {mark && (
        <span className="api-line-mark pk-label" aria-hidden="true">
          {mark}
        </span>
      )}
      {typeof children === 'string' ? <BreakableText text={children} /> : children}
    </pre>
  )
}

/**
 * A declaration's signature in the diff: a whole added or removed line, the
 * unchanged line, or the changed line: inline with its removed and added
 * runs when most of it survives, otherwise a removed line above an added one
 * (marking scattered runs of a rewrite would only add noise).
 */
export function DiffSignature({row}: {row: EntityChange<Entity>}) {
  const before = row.before && signatureOf(row.before),
    after = row.after && signatureOf(row.after)
  const segments = useMemo(
    () => (before !== undefined && after !== undefined && before !== after ? signatureSegments(before, after) : undefined),
    [before, after],
  )
  if (after === undefined) {
    return (
      <Line tone="removed">
        <Plain text={before ?? ''} />
      </Line>
    )
  }
  if (before === undefined) {
    return (
      <Line tone="added">
        <Plain text={after} />
      </Line>
    )
  }
  if (!segments) {
    return (
      <Line>
        <Plain text={after} />
      </Line>
    )
  }
  return (
    <div className="api-signature-change">
      <p className="sr-only">
        Signature changed from “{before}” to “{after}”.
      </p>
      <div aria-hidden="true">
        {signatureLayout(segments) === 'inline' ? (
          <Line>
            <Segments segments={segments} />
          </Line>
        ) : (
          <>
            <Line tone="removed">
              <Plain text={before} />
            </Line>
            <Line tone="added">
              <Plain text={after} />
            </Line>
          </>
        )}
      </div>
    </div>
  )
}

/**
 * One revision's signature, as a side-by-side pane or an extraction shows it.
 * With emphasis, a changed signature is tinted in its change's hue (a pane
 * marks only its side's changes: removed in Before, added in After, modified
 * in both), with no sign, marking what the other revision lacks when most of
 * it survives.
 */
export function RevisionSignature({row, side, emphasized}: {row: EntityChange<Entity>; side: Side; emphasized: boolean}) {
  const own = signatureOf(row[side]!)
  const other = side === 'before' ? row.after : row.before
  const otherSignature = other && signatureOf(other)
  const tokens = useMemo(() => {
    if (!emphasized || otherSignature === undefined || otherSignature === own) return undefined
    const segments = side === 'before' ? signatureSegments(own, otherSignature) : signatureSegments(otherSignature, own)
    return signatureLayout(segments) === 'inline' ? signatureTokens(segments, side) : undefined
  }, [emphasized, own, otherSignature, side])
  const change = classifyChange(row)
  if (!emphasized || otherSignature === own || change === 'unchanged') {
    return (
      <Line>
        <Plain text={own} />
      </Line>
    )
  }
  return (
    <Line tone={change} signed={false}>
      {tokens ? <Marked tokens={tokens} /> : <Plain text={own} />}
    </Line>
  )
}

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
              <Text variant="meta">details changed: {change.details.join(', ')}</Text>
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
