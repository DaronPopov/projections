// The start card: the events that start the workflow, each with its filters.
import {classifyChange, isChanged} from '@githubnext/projections-renderer-kit'
import {EntityCard} from '@githubnext/projections-renderer-kit/react'
import type {Entity} from '@githubnext/projections-schemas'
import type {EntityChange} from '@githubnext/projections-renderer-sdk/presentation'
import {entries, triggerEvents, type Entry, type TriggerEvent} from './model.js'
import {code, Single, Value, Values, type Frame} from './values.js'
import {Title} from './header.js'

/** Filters in words. */
const filterWords: Readonly<Record<string, string>> = {
  'branches-ignore': 'not branches',
  'tags-ignore': 'not tags',
  'paths-ignore': 'not paths',
  workflows: 'after',
}

/** Filters Actions reads in order, a later `!pattern` overriding an earlier one: their order is part of them. */
const ordered = new Set(['branches', 'branches-ignore', 'tags', 'tags-ignore', 'paths', 'paths-ignore'])

/** A filter's patterns, each occurrence its own item, so a repeated pattern isn't lost. */
function occurrences(texts: readonly string[]): {key: string; text: string}[] {
  const seen = new Map<string, number>()
  return texts.map(text => {
    const count = seen.get(text) ?? 0
    seen.set(text, count + 1)
    return {key: count ? `${text}\u0000${count}` : text, text}
  })
}

/** Whether the patterns both revisions keep are in another order. */
function reordered(before: readonly {key: string}[], after: readonly {key: string}[]): boolean {
  const kept = new Set(after.map(item => item.key))
  const had = new Set(before.map(item => item.key))
  const was = before.filter(item => kept.has(item.key))
  const now = after.filter(item => had.has(item.key))
  return was.some((item, at) => item.key !== now[at]?.key)
}

/** A filter's patterns marked: one whose order changed reads as its old list removed and its new one added. */
function patterns(key: string, before: readonly string[], after: readonly string[], frame: Frame): Entry[] {
  const was = occurrences(before),
    now = occurrences(after)
  if (!ordered.has(key) || !reordered(was, now)) return entries(was, now, frame.side)
  const tagged = (side: string) => (item: {key: string; text: string}) => ({...item, key: `${side}\u0000${item.key}`})
  return entries(was.map(tagged('before')), now.map(tagged('after')), frame.side)
}

/** One event and its filters; an event that arrives or leaves carries its filters with it, unmarked. */
function Event({
  event,
  was,
  is,
  frame,
  strength,
}: {
  event: Entry
  was?: TriggerEvent | undefined
  is?: TriggerEvent | undefined
  frame: Frame
  strength: number
}) {
  const keys = [...new Set([...(was?.filters ?? []), ...(is?.filters ?? [])].map(filter => filter.key))]
  const whole = event.mark === 'added' || event.mark === 'removed'
  const values = (side: TriggerEvent | undefined, key: string) => side?.filters.find(filter => filter.key === key)?.values ?? []
  return (
    <div className="gha-event">
      <dt className="gha-event-name">
        <Value mark={whole ? event.mark : 'unchanged'} frame={frame} strength={strength}>
          {code(event.key)}
        </Value>
      </dt>
      {keys.map(key => {
        const items = patterns(key, values(was, key), values(is, key), frame).map(entry =>
          whole ? {...entry, mark: 'unchanged' as const} : entry,
        )
        return items.length ? (
          <dd key={key} className="gha-filter">
            <span className="gha-filter-key">{filterWords[key] ?? key}</span>
            <Values items={items} frame={frame} strength={strength} />
          </dd>
        ) : null
      })}
    </div>
  )
}

/** What starts the workflow: its name, then each event with its branches, paths, types, schedules or inputs. */
export function TriggerCard({row, frame}: {row: EntityChange<Entity>; frame: Frame}) {
  const strength = frame.strength(row)
  const before = triggerEvents(row.before ?? row.after),
    after = triggerEvents(row.after ?? row.before)
  const shown = frame.side === 'before' ? before : after
  const events = entries(
    before.events.map(event => ({key: event.event, text: JSON.stringify(event.filters)})),
    after.events.map(event => ({key: event.event, text: JSON.stringify(event.filters)})),
    frame.side,
  )
  const mark = frame.side === 'diff' && frame.comparing && isChanged(row) ? classifyChange(row) : undefined
  return (
    <EntityCard
      id={row.id}
      label={
        <Title kind="Triggers">
          {row.before && row.after && before.workflow !== after.workflow ? (
            <Single
              before={before.workflow ?? 'Workflow'}
              after={after.workflow ?? 'Workflow'}
              frame={frame}
              strength={strength}
              render={text => text}
            />
          ) : (
            (shown.workflow ?? 'Workflow')
          )}
        </Title>
      }
      selected={frame.props.selectedId === row.id}
      onSelect={frame.props.onSelect}
      // In the diff only a changed card reserves the status footer it shows; an unchanged one hugs its content. A pane
      // reserves it on every card, as it would with nothing to compare.
      {...(frame.comparing && (frame.side !== 'diff' || isChanged(row)) ? {change: row, emphasis: strength} : {})}
      {...(mark ? {mark} : {})}
      // Modified triggers say what changed inside; the card stays neutral so change colors never nest.
      holdsChanges={frame.comparing && row.status === 'modified' && (frame.side === 'diff' || strength > 0.01)}
    >
      <dl className="gha-events">
        {events.map(event => (
          <Event
            key={event.key}
            event={event}
            was={before.events.find(item => item.event === event.key)}
            is={after.events.find(item => item.event === event.key)}
            frame={frame}
            strength={strength}
          />
        ))}
      </dl>
    </EntityCard>
  )
}
