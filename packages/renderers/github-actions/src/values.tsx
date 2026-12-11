// What every card reads (the frame) and how it writes values: plain text, identifiers in monospace, each change in its
// hue with its sign, struck through when it leaves, old → new when it changes in place. No pills: a card reads as text.
// A side-by-side pane draws its side's values only, in their hue, with no signs and nothing struck: the kit's marks
// (`ValueMark`, `ValueList`) do that for a held pane, so these take the same props in every mode.
import type {ReactNode} from 'react'
import {Fact, ValueChange, ValueList, ValueMark, type RendererProps, type ValueItem} from '@githubnext/projections-renderer-kit/react'
import type {Entity} from '@githubnext/projections-schemas'
import {identifier, type EntityChange} from '@githubnext/projections-renderer-sdk/presentation'
import {paneChange} from '@githubnext/projections-renderer-kit'
import {presenceStatus} from '@githubnext/projections-renderer-kit/policy'
import type {Entry, Mark, Side} from './model.js'

/** What every card reads: the host's props, the revision shown and how strongly a change shows. */
export interface Frame {
  props: RendererProps
  side: Side
  comparing: boolean
  /** A change's emphasis in this frame: 0 at the endpoints, with highlighting off, and for unchanged items. */
  strength: (row: EntityChange<Entity>) => number
  /** The cards a changed link the side draws starts or ends at (`changedLinkEnds`). */
  joined?: ReadonlySet<string>
  /** How many of each shown job's needs the Changes scope leaves out (`hiddenNeeds`), by row ID. */
  hiddenNeeds?: ReadonlyMap<string, number>
}

/** A mark as this frame shows it: the diff marks everything; a side-by-side pane only its side's (`paneChange`). */
export const shownMark = (mark: Mark, frame: Frame): Mark => paneChange(mark, frame.props.pane)

/** Text as code (an identifier, a path, a value) or as words. */
export const code = (text: string) => (
  <code {...identifier} className="gha-code">
    {text}
  </code>
)

const words: Partial<Record<Mark, string>> = {added: 'added: ', removed: 'removed: '}

/** A shown mark in words, for assistive technology: what color and dashes say. */
export const spoken = (mark: Mark) => (mark === 'unchanged' ? '' : (words[mark] ?? 'changed: '))

/** One value, marked (the kit's `ValueMark`): its sign (none in a pane), its change in words, at the job's emphasis. */
export function Value({
  mark,
  strength,
  sign = true,
  children,
}: {
  mark: Mark
  frame: Frame
  strength: number
  /** Puts the change's sign before the value (the default); off for a value whose change an owner beside it signs. */
  sign?: boolean
  children: ReactNode
}) {
  return (
    <ValueMark change={mark} sign={sign} emphasis={strength}>
      {children}
    </ValueMark>
  )
}

/** A value that changed in place, as text: the old one struck through, then the new one. */
export function Changed({before, after}: {before: ReactNode; after: ReactNode}) {
  return <ValueChange variant="text" before={before} after={after} />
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

/** Entries as text (the kit's `ValueList`): on one line, comma-separated, or one per line. */
export function Values({
  items,
  frame,
  strength,
  render = code,
  list = false,
  separator = ',',
  sign = true,
  label,
}: {
  items: readonly Entry[]
  frame: Frame
  strength: number
  render?: (text: string) => ReactNode
  list?: boolean
  /** Between items on a line: a comma, or a middot for pairs that hold spaces of their own. */
  separator?: ',' | '·'
  /** Puts each changed item's sign before it (the default); off for items whose change an owner beside them signs. */
  sign?: boolean
  /** The list's accessible name. */
  label: string
}) {
  // A pane's entries are already its side's; the kit shows a modified item's own value there, old → new in the diff.
  const values: ValueItem[] = items.map(entry =>
    frame.side === 'diff' && entry.mark === 'modified' && entry.was !== undefined
      ? {key: entry.key, label: render(entry.text), was: render(entry.was), change: 'modified'}
      : {key: entry.key, label: render(entry.text), change: entry.mark},
  )
  return (
    <ValueList
      items={values}
      label={label}
      layout={list ? 'stack' : 'inline'}
      separator={separator === '·' ? 'dot' : 'comma'}
      sign={sign}
      emphasis={strength}
    />
  )
}

/** One fact of a card (the kit's `Fact`): its name, then its value, on one baseline. */
export function Row({title, children}: {title: string; children: ReactNode}) {
  return <Fact label={title}>{children}</Fact>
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
  /** The job's emphasis, which the value's change follows. */
  strength: number
  render: (text: string) => ReactNode
}) {
  const shown = frame.side === 'before' ? before : after
  // A pane marks a value that differs from the other revision in its hue: its side's own value, as the kit's marks do.
  if (frame.side !== 'diff' && before !== after && shown !== undefined) {
    const other = frame.side === 'before' ? after : before
    const mark: Mark = other === undefined ? presenceStatus(frame.side === 'before', frame.side === 'after') : 'modified'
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
        <Value mark={before === undefined ? 'added' : 'removed'} frame={frame} strength={strength}>
          {render(text)}
        </Value>
      )
    }
    return <Changed before={render(before)} after={render(after)} />
  }
  return shown === undefined ? null : <>{render(shown)}</>
}
