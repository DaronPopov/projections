// The parts of `ValueChange`: a value cut to its limit, and a list's change as the members it gained and lost.
import type {ReactNode} from 'react'
import {changedValue, identifier as identifierAttributes} from '@githubnext/projections-renderer-sdk/presentation'
import {listSigns, type ListMembers} from '../diff/lines.js'
import {cutAtBreak, cutChange, excerptAttribute} from '../cut.js'
import {breakable} from './breakable.js'

/**
 * A value as `ValueChange` shows it: a string over `limit` characters cut at a word or identifier boundary
 * (`cutAtBreak`), with the whole string for its tooltip; anything else as it is.
 */
export function cut(value: ReactNode, limit: number | false): {shown: ReactNode; whole?: string; excerpt?: true} {
  if (typeof value !== 'string' || limit === false) return {shown: value}
  const shown = cutAtBreak(value, limit)
  return shown === value ? {shown} : {shown, whole: value}
}

export type Cut = ReturnType<typeof cut>

/**
 * A change's two values as `ValueChange` shows them: two strings over `limit` cut together, from the word where they
 * first differ when what they share would hide it (`cutChange`); anything else each as `cut` cuts it. A side that
 * starts past what the two share is an excerpt (`excerpt`), as a diff card's excerpt of a long change is.
 */
export function cutBoth(before: ReactNode, after: ReactNode, limit: number | false): [Cut, Cut] {
  if (typeof before !== 'string' || typeof after !== 'string' || limit === false) return [cut(before, limit), cut(after, limit)]
  const [was, now] = cutChange(before, after, limit)
  const side = (shown: string, whole: string): Cut => {
    if (shown === whole) return {shown}
    return shown.startsWith('…') && !whole.startsWith('…') ? {shown, whole, excerpt: true} : {shown, whole}
  }
  return [side(was, before), side(now, after)]
}

/**
 * The mark of a side that is an excerpt (`cutBoth`): its ellipsis stands for the start both sides share, left out to
 * show where they differ, which the `wrap-before-cut` check passes by (`excerptAttribute`) as it does a diff card's.
 */
export function excerptMark(side: Cut): {[excerptAttribute]?: ''} {
  return side.excerpt ? {[excerptAttribute]: ''} : {}
}

export type Scalar = string | number | boolean | null
export const scalarList = (value: unknown): value is readonly Scalar[] =>
  Array.isArray(value) &&
  value.every(item => item === null || typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean')

/** How many characters two texts share at their start. */
function sharedStart(a: string, b: string): number {
  let at = 0
  while (at < a.length && at < b.length && a.charAt(at) === b.charAt(at)) at++
  return at
}

/** Texts grouped by how they read once cut. */
function byCut(texts: Iterable<string>, cuts: ReadonlyMap<string, Cut>): string[][] {
  const groups = new Map<unknown, string[]>()
  for (const text of texts) {
    const key = cuts.get(text)?.shown
    groups.set(key, [...(groups.get(key) ?? []), text])
  }
  return [...groups.values()]
}

/**
 * Each member's text cut to `limit` as `cut` cuts it, except members whose cuts would read alike though they differ (a
 * long name changed only at its end): each of those is cut against the one it shares the longest start with
 * (`cutChange`), so it shows where it differs from it; any that still read alike are shown whole.
 */
function memberCuts(texts: readonly string[], limit: number | false): Map<string, Cut> {
  const cuts = new Map(texts.map(text => [text, cut(text, limit)]))
  if (limit === false) return cuts
  const whole = (text: string, shown: string): Cut => (shown === text ? {shown} : {shown, whole: text})
  for (const group of byCut(new Set(texts), cuts)) {
    if (group.length < 2) continue
    for (const text of group) {
      const others = group.filter(other => other !== text)
      const nearest = others.reduce((best, other) => (sharedStart(text, other) > sharedStart(text, best) ? other : best))
      cuts.set(text, whole(text, cutChange(nearest, text, limit)[1]))
    }
  }
  for (const group of byCut(cuts.keys(), cuts)) if (group.length > 1) for (const text of group) cuts.set(text, {shown: text})
  return cuts
}

/** A list's change as the members it gained and lost: each removed one struck through, then each added one. */
export function MemberChange({
  members,
  variant,
  code,
  limit,
  className,
}: {
  members: ListMembers
  variant: 'pills' | 'text'
  code: boolean
  limit: number | false
  className?: string | undefined
}) {
  const label = code ? identifierAttributes : {}
  const pill = variant === 'pills'
  const cuts = memberCuts([...members.removed, ...members.added], limit)
  const member = (text: string, change: 'added' | 'removed', key: string) => {
    const Tag = change === 'removed' ? 'del' : 'ins'
    const {shown, whole} = cuts.get(text) ?? cut(text, limit)
    return (
      <Tag key={key} className={pill ? 'pk-change-pill' : 'pk-value-mark'} data-change={change} {...changedValue} title={whole}>
        <span className="sr-only">{change === 'removed' ? 'removed ' : 'added '}</span>
        {!pill && (
          <span className="pk-value-sign" aria-hidden="true">
            {listSigns[change]}
          </span>
        )}
        <span className={pill ? 'pk-label' : undefined} {...label}>
          {/* Broken only between its words, as every value is (paperless-ngx trial F-ada7b9547114). */}
          {breakable(shown, {title: whole})}
        </span>
      </Tag>
    )
  }
  return (
    <span className={`pk-value-change${className ? ` ${className}` : ''}`} data-members="" {...(pill ? {} : {'data-variant': 'text'})}>
      {members.removed.map((text, index) => member(text, 'removed', `removed-${index}`))}
      {members.added.map((text, index) => member(text, 'added', `added-${index}`))}
    </span>
  )
}

/**
 * An item a list gained or lost, marked where it stands in its list (`listChange`): in its change's hue, struck through
 * when removed, with its sign (`+`, `−`) so the change never rests on hue alone. `sign` false continues an item a line
 * break split, whose sign its first part showed.
 */
export function ListChangeMark({change, sign = true, children}: {change: 'added' | 'removed'; sign?: boolean; children: ReactNode}) {
  const Tag = change === 'removed' ? 'del' : 'ins'
  return (
    <Tag className="pk-value-mark" data-change={change} {...changedValue}>
      {sign && (
        <>
          <span className="sr-only">{change === 'removed' ? 'removed ' : 'added '}</span>
          <span className="pk-value-sign" aria-hidden="true">
            {listSigns[change]}
          </span>
        </>
      )}
      {children}
    </Tag>
  )
}
