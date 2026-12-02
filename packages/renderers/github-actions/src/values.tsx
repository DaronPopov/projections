// What every card reads (the frame) and how it writes values: plain text, identifiers in monospace, each change in its
// hue with its sign, struck through when it leaves, old → new when it changes in place. No pills: a card reads as text.
import type {ReactNode} from 'react'
import type {RendererProps} from '@githubnext/projections-renderer-kit/react'
import type {Entity} from '@githubnext/projections-schemas'
import {identifier, type EntityChange} from '@githubnext/projections-renderer-sdk/presentation'
import type {Entry, Mark, Side} from './model.js'
import type {Style} from './stage.js'

/** What every card reads: the host's props, the revision shown and how strongly a change shows. */
export interface Frame {
  props: RendererProps
  side: Side
  comparing: boolean
  /** A change's emphasis in this frame: 0 at the endpoints, with highlighting off, and for unchanged items. */
  strength: (row: EntityChange<Entity>) => number
}

/** A mark as this frame shows it: the diff marks everything; a side-by-side pane tints only while emphasized. */
export function shownMark(mark: Mark, frame: Frame, strength: number): Mark {
  if (frame.side === 'diff') return mark
  return strength <= 0.01 ? 'unchanged' : mark
}

/** Text as code (an identifier, a path, a value) or as words. */
export const code = (text: string) => (
  <code {...identifier} className="gha-code">
    {text}
  </code>
)

const signs: Partial<Record<Mark, string>> = {added: '+', removed: '−'}
const words: Partial<Record<Mark, string>> = {added: 'added: ', removed: 'removed: '}

/** A shown mark in words, for assistive technology: what color and dashes say. */
export const spoken = (mark: Mark) => (mark === 'unchanged' ? '' : (words[mark] ?? 'changed: '))

/** One value, marked: its sign in the diff (a pane hides it), its change in words for assistive technology. */
export function Value({mark, frame, strength, children}: {mark: Mark; frame: Frame; strength: number; children: ReactNode}) {
  const shown = shownMark(mark, frame, strength)
  if (shown === 'unchanged') return <span className="gha-value">{children}</span>
  const Tag = shown === 'removed' ? 'del' : shown === 'added' ? 'ins' : 'span'
  // The diff always marks a change; with highlighting off its hue fades to neutral.
  const style: Style = {'--emphasis': frame.side === 'diff' ? frame.props.highlighting : strength}
  return (
    <Tag className="gha-value" data-change-hue={shown} style={style}>
      <span className="sr-only">{spoken(shown)}</span>
      {frame.side === 'diff' && signs[shown] !== undefined && (
        <span className="gha-sign" aria-hidden="true">
          {signs[shown]}
        </span>
      )}
      {children}
    </Tag>
  )
}

/** A value that changed in place: the old one struck through, then the new one. */
export function Changed({before, after}: {before: ReactNode; after: ReactNode}) {
  return (
    <span className="gha-value-change">
      <del className="gha-value" data-change-hue="removed">
        <span className="sr-only">was </span>
        {before}
      </del>
      <span className="gha-arrow-text" aria-hidden="true">
        →
      </span>
      <ins className="gha-value" data-change-hue="added">
        <span className="sr-only">, now </span>
        {after}
      </ins>
    </span>
  )
}

/** One entry as it reads in this frame: old → new in the diff when it changed in place, else marked. */
export function EntryValue({
  entry,
  frame,
  strength,
  render = code,
}: {
  entry: Entry
  frame: Frame
  strength: number
  render?: (text: string) => ReactNode
}) {
  if (frame.side === 'diff' && entry.mark === 'modified' && entry.was !== undefined) {
    return <Changed before={render(entry.was)} after={render(entry.text)} />
  }
  return (
    <Value mark={entry.mark} frame={frame} strength={strength}>
      {render(entry.text)}
    </Value>
  )
}

/** Entries as text: on one line, comma-separated, or one per line. */
export function Values({
  items,
  frame,
  strength,
  render,
  list = false,
  separator = ',',
}: {
  items: readonly Entry[]
  frame: Frame
  strength: number
  render?: (text: string) => ReactNode
  list?: boolean
  /** Between items on a line: a comma, or a middot for pairs that hold spaces of their own. */
  separator?: ',' | '·'
}) {
  return (
    <span className={list ? 'gha-values gha-list' : 'gha-values'} data-separator={separator === '·' ? 'dot' : 'comma'}>
      {items.map(entry => (
        <span key={entry.key} className="gha-item">
          <EntryValue entry={entry} frame={frame} strength={strength} {...(render ? {render} : {})} />
        </span>
      ))}
    </span>
  )
}

/** One fact of a card: its name, then its value, on one baseline. */
export function Row({title, children}: {title: string; children: ReactNode}) {
  return (
    <div className="gha-fact">
      <dt>{title}</dt>
      <dd>{children}</dd>
    </div>
  )
}

/** One value that may change: old → new in the diff, the side's own in a pane. */
export function Single({
  before,
  after,
  frame,
  strength,
  render,
}: {
  before?: string | undefined
  after?: string | undefined
  frame: Frame
  /** The job's emphasis: a pane tints a value that differs from the other revision only while it's emphasized. */
  strength: number
  render: (text: string) => ReactNode
}) {
  const shown = frame.side === 'before' ? before : after
  // A pane tints a value that differs only while the change shows; at rest it reads as with nothing to compare.
  if (frame.side !== 'diff' && before !== after && shown !== undefined && strength > 0.01) {
    const other = frame.side === 'before' ? after : before
    const mark: Mark = other === undefined ? (frame.side === 'before' ? 'removed' : 'added') : 'modified'
    return (
      <Value mark={mark} frame={frame} strength={strength}>
        {render(shown)}
      </Value>
    )
  }
  if (frame.side === 'diff' && before !== after) {
    if (before === undefined || after === undefined) {
      const text = before ?? after ?? ''
      return (
        <Value mark={before === undefined ? 'added' : 'removed'} frame={frame} strength={1}>
          {render(text)}
        </Value>
      )
    }
    return <Changed before={render(before)} after={render(after)} />
  }
  return shown === undefined ? null : <>{render(shown)}</>
}
