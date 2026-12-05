import {useMemo} from 'react'
import type {Entity} from '@githubnext/projections-schemas'
import {identifier, type EntityChange} from '@githubnext/projections-renderer-sdk/presentation'
import {Fact, Facts, Text} from '@githubnext/projections-renderer-kit/react'
import {dataChanges} from './model.js'
import {
  overloadChanges,
  signatureLayout,
  signatureOf,
  signatureSegments,
  signatureTokens,
  type OverloadChange,
  type Segment,
  type Side,
} from './signature.js'
import {ChangedLines, Line, Marked, OverloadLines, RevisionOverloadLines, type Tone} from './signature-lines.js'

/**
 * A declaration's signature in the diff: a whole added or removed line, the
 * unchanged line, or the changed line: inline with its removed and added
 * runs when most of it survives, otherwise a removed line above an added one
 * (marking scattered runs of a rewrite would only add noise). A signature with
 * overloads is compared overload by overload (`overloadChanges`): each changed
 * one on lines of its own, and the unchanged ones counted in their place.
 */
export function DiffSignature({row}: {row: EntityChange<Entity>}) {
  const before = row.before && signatureOf(row.before),
    after = row.after && signatureOf(row.after)
  const diff = useMemo(():
    | {overloads: OverloadChange[]; segments?: undefined}
    | {overloads?: undefined; segments: Segment[]}
    | undefined => {
    if (before === undefined || after === undefined || before === after) return undefined
    const overloads = overloadChanges(before, after)
    return overloads ? {overloads} : {segments: signatureSegments(before, after)}
  }, [before, after])
  if (after === undefined) return <Line tone="removed">{before}</Line>
  if (before === undefined) return <Line tone="added">{after}</Line>
  if (!diff) return <Line>{after}</Line>
  return (
    <div className="api-signature-change">
      <p className="sr-only">
        Signature changed from “{before}” to “{after}”.
      </p>
      <div aria-hidden="true">
        {diff.overloads ? (
          <OverloadLines changes={diff.overloads} />
        ) : (
          <ChangedLines before={before} after={after} segments={diff.segments} />
        )}
      </div>
    </div>
  )
}

/**
 * One revision's signature, as a side-by-side pane or an extraction shows it.
 * With emphasis, a changed signature is this side's line of a split diff,
 * marking what the other revision lacks when most of it survives; with
 * overloads, each overload is a line of its own, and only those the other
 * revision lacks or has changed are marked.
 */
export function RevisionSignature({row, side, emphasized}: {row: EntityChange<Entity>; side: Side; emphasized: boolean}) {
  const own = signatureOf(row[side]!)
  const other = side === 'before' ? row.after : row.before
  const otherSignature = other && signatureOf(other)
  const changed = emphasized && otherSignature !== undefined && otherSignature !== own
  const overloads = useMemo(() => {
    if (!changed) return undefined
    return side === 'before' ? overloadChanges(own, otherSignature) : overloadChanges(otherSignature, own)
  }, [changed, own, otherSignature, side])
  const tokens = useMemo(() => {
    if (!changed || overloads) return undefined
    const segments = side === 'before' ? signatureSegments(own, otherSignature) : signatureSegments(otherSignature, own)
    return signatureLayout(segments) === 'inline' ? signatureTokens(segments, side) : undefined
  }, [changed, overloads, own, otherSignature, side])
  const tone: Tone = side === 'before' ? 'removed' : 'added'
  if (!emphasized || otherSignature === own) return <Line>{own}</Line>
  if (overloads) return <RevisionOverloadLines changes={overloads} side={side} />
  return <Line tone={tone}>{tokens ? <Marked tokens={tokens} /> : own}</Line>
}

/** Above this many changed fields, a row lists these and counts the rest. */
const dataChangeLimit = 6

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
 * its Modified status muted.
 */
function FieldChange({before, after, code}: {before: string | undefined; after: string | undefined; code: boolean}) {
  const label = code ? identifier : {}
  return (
    <span className="pk-value-change" data-variant="text">
      {before !== undefined && (
        <del className="pk-value-mark" data-change-hue="removed">
          <span className="sr-only">was </span>
          <span {...label}>{before}</span>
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
          <span {...label}>{after}</span>
        </ins>
      )}
    </span>
  )
}

/**
 * What else changed in a changed declaration, under its signature: each changed `data` field (`dataChanges`) as its
 * path and its old value struck through before the new one, so a change the signature doesn't show (a description, an
 * attribute) is still visible. Its colours follow the row's `emphasis`; an unchanged row (whose values may differ within
 * a volatile tolerance) lists nothing.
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
          <Fact key={change.path} label={change.path} emphasis={emphasis}>
            {/* Contract facts are code (types, attributes); other fields, such as a description, are prose. */}
            <FieldChange code={change.path.startsWith('contract.')} before={valueText(change.before)} after={valueText(change.after)} />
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
