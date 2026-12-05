// A signature's lines as the api renderer draws them: whole, toned, marked run by run, and overload by overload.
import type {ReactNode} from 'react'
import {identifier, keyed} from '@githubnext/projections-renderer-sdk/presentation'
import {Text} from '@githubnext/projections-renderer-kit/react'
import {signatureLayout, signatureTokens, type OverloadChange, type Segment, type Side, type Token} from './signature.js'

export type Tone = 'added' | 'removed'
const toneMarks: Record<Tone, string> = {added: '+', removed: '−'}

/** One signature line; a toned line carries a `+` or `−` marker in its gutter. */
export function Line({tone, children}: {tone?: Tone | undefined; children: ReactNode}) {
  return (
    <pre className={`api-signature pk-label${tone ? ` ${tone}` : ''}`} {...(tone ? {'data-change-hue': tone} : {})} {...identifier}>
      {tone && (
        <span className="api-line-mark pk-label" aria-hidden="true">
          {toneMarks[tone]}
        </span>
      )}
      {children}
    </pre>
  )
}

/** A revision's runs, marking the ones the other revision lacks. */
export function Marked({tokens}: {tokens: Token[]}) {
  return keyed(tokens, token => `${token.changed ? 'changed' : 'same'}:${token.text}`).map(([key, token]) =>
    token.changed ? <mark key={key}>{token.text}</mark> : <span key={key}>{token.text}</span>,
  )
}

const segmentElement = (segment: Segment, index: number) =>
  segment.kind === 'removed' ? (
    <del key={index} data-change-hue="removed">
      {segment.text}
    </del>
  ) : segment.kind === 'added' ? (
    <ins key={index} data-change-hue="added">
      {segment.text}
    </ins>
  ) : (
    <span key={index}>{segment.text}</span>
  )

/** A changed signature's lines: inline with its removed and added runs when most of it survives, else removed then added. */
export function ChangedLines({before, after, segments}: {before: string; after: string; segments: readonly Segment[]}) {
  return signatureLayout(segments) === 'inline' ? (
    <Line>{segments.map(segmentElement)}</Line>
  ) : (
    <>
      <Line tone="removed">{before}</Line>
      <Line tone="added">{after}</Line>
    </>
  )
}

/** A run of overloads the same in both revisions, as the diff counts them in their place. */
function UnchangedOverloads({count}: {count: number}) {
  return (
    <p className="api-overloads-unchanged">
      <Text variant="meta">{count === 1 ? '1 unchanged overload' : `${count} unchanged overloads`}</Text>
    </p>
  )
}

/** Overload changes in order, each run of unchanged overloads counted in its place. */
export function OverloadLines({changes}: {changes: readonly OverloadChange[]}) {
  const lines: ReactNode[] = []
  let unchanged = 0
  const count = () => {
    if (unchanged) lines.push(<UnchangedOverloads key={`same-${lines.length}`} count={unchanged} />)
    unchanged = 0
  }
  for (const change of changes) {
    if (change.kind === 'same') {
      unchanged++
      continue
    }
    count()
    const key = `${change.kind}-${lines.length}`
    lines.push(
      change.kind === 'changed' ? (
        <ChangedLines key={key} before={change.before} after={change.after} segments={change.segments} />
      ) : (
        <Line key={key} tone={change.kind}>
          {change.text}
        </Line>
      ),
    )
  }
  count()
  return lines
}

/**
 * One revision's overloads, each a line: those the other revision lacks toned whole, changed ones toned with what the
 * other lacks marked (when most of the overload survives), the rest plain.
 */
export function RevisionOverloadLines({changes, side}: {changes: readonly OverloadChange[]; side: Side}) {
  const tone: Tone = side === 'before' ? 'removed' : 'added'
  const mine = changes.filter(change => change.kind !== (side === 'before' ? 'added' : 'removed'))
  return keyed(mine, change => (change.kind === 'changed' ? change[side] : change.text)).map(([key, change]) => {
    if (change.kind === 'same') return <Line key={key}>{change.text}</Line>
    if (change.kind !== 'changed') {
      return (
        <Line key={key} tone={tone}>
          {change.text}
        </Line>
      )
    }
    const marked = signatureLayout(change.segments) === 'inline' ? signatureTokens(change.segments, side) : undefined
    return (
      <Line key={key} tone={tone}>
        {marked ? <Marked tokens={marked} /> : change[side]}
      </Line>
    )
  })
}
