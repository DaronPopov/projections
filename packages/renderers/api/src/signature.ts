import type {Entity} from '@githubnext/projections-schemas'
import {overloadChanges, overloadSeparator, type OverloadChange} from './overloads.js'
import {tokenSegments, type Segment} from './tokens.js'

export {overloadChanges, signatureOverloads, type OverloadChange} from './overloads.js'
export type {Segment} from './tokens.js'

export type Side = 'before' | 'after'

/** A run of one revision's signature, marked when the other revision lacks it. */
export interface Token {
  text: string
  changed: boolean
}

/**
 * Two signatures merged into one sequence of shared, removed and added runs,
 * following their longest common token subsequence; removals come before the
 * additions that replace them. Signatures with overloads are compared overload by
 * overload (see `overloadChanges`); signatures too long to compare cheaply are
 * one removal and one addition.
 */
export function signatureSegments(before: string, after: string): Segment[] {
  const overloads = overloadChanges(before, after)
  return overloads ? overloadSegments(overloads) : tokenSegments(before, after)
}

/** One revision's signature as runs, marking what the other revision lacks. */
export function signatureTokens(segments: readonly Segment[], side: Side): Token[] {
  const own = side === 'before' ? 'removed' : 'added'
  return segments
    .filter(segment => segment.kind === 'same' || segment.kind === own)
    .map(segment => ({text: segment.text, changed: segment.kind !== 'same'}))
}

/**
 * How a changed signature reads best: `inline`, one line with removed and
 * added runs in place, when it mostly survives (or only gains or loses one
 * run); `split`, a removed line above an added line, when most of it is
 * rewritten.
 */
export function signatureLayout(segments: readonly Segment[]): 'inline' | 'split' {
  const length = (kind: Segment['kind']) => segments.reduce((sum, segment) => (segment.kind === kind ? sum + segment.text.length : sum), 0)
  const same = length('same')
  if (!same) return 'split'
  const changes = segments.filter(segment => segment.kind !== 'same').length
  return changes <= 1 || same >= Math.max(same + length('removed'), same + length('added')) / 2 ? 'inline' : 'split'
}

export function signatureOf(entity: Entity): string {
  return typeof entity.data?.signature === 'string' ? entity.data.signature : entity.kind
}

/** Overload changes as one sequence of runs, each separator belonging to the revisions that have it. */
function overloadSegments(changes: readonly OverloadChange[]): Segment[] {
  const segments: Segment[] = []
  const push = (text: string, kind: Segment['kind']) => {
    const last = segments.at(-1)
    if (last?.kind === kind) last.text += text
    else if (text) segments.push({text, kind})
  }
  let beforeCount = 0,
    afterCount = 0
  for (const change of changes) {
    const inBefore = change.kind !== 'added',
      inAfter = change.kind !== 'removed'
    const [separatesBefore, separatesAfter] = [inBefore && beforeCount > 0, inAfter && afterCount > 0]
    if (separatesBefore || separatesAfter) {
      push(overloadSeparator, separatesBefore && separatesAfter ? 'same' : separatesBefore ? 'removed' : 'added')
    }
    if (change.kind === 'changed') {
      for (const segment of change.segments) push(segment.text, segment.kind)
    } else {
      push(change.text, change.kind)
    }
    if (inBefore) beforeCount++
    if (inAfter) afterCount++
  }
  return segments
}
