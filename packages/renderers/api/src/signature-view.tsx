import {useMemo, type ReactNode} from 'react'
import type {Entity} from '@githubnext/projections-schemas'
import {changedValue, identifier, type EntityChange} from '@githubnext/projections-renderer-sdk/presentation'
import {classifyChange, type ChangeClassification} from '@githubnext/projections-renderer-kit'
import {BreakableText} from '@githubnext/projections-renderer-kit/react'
import {Marked, Plain, Segments} from './runs.js'
import {signatureLayout, signatureOf, signatureSegments, signatureTokens, type Side} from './signature.js'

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
