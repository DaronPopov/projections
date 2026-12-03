// Quiet text for a card's facts: a key-value list with human labels (`Facts`, `Fact`), and a list of values whose items
// arrive, leave or change, marked inline in their change's hue rather than each drawn as a pill (`ValueList`).
import type {ReactNode} from 'react'
import {identifier as identifierAttributes} from '@githubnext/projections-renderer-sdk/presentation'
import {statusLabels, type ChangeClassification} from '../emphasis.js'
import {ValueChange, ValueText} from './diff-components.js'
import {Chip, Chips} from './chip.js'

const signs: Partial<Record<ChangeClassification, string>> = {added: '+', removed: '−', modified: '~', renamed: '~'}

const hasContent = (value: ReactNode) => value !== undefined && value !== null && value !== false && value !== ''

const emphasisStyle = (emphasis: number | undefined) =>
  emphasis === undefined ? undefined : ({'--emphasis': emphasis} as Record<string, number>)

/**
 * A key-value list: each row a label in the UI font, muted, and its value, the labels in one column so every value
 * starts at the same place. Use it for an item's facts and settings, rather than pills; `labelFont="code"` is for
 * labels that are data keys (`Fields` is that).
 */
export function Facts({
  children,
  labelFont = 'text',
  label,
  className,
}: {
  children: ReactNode
  /** `text` (the default) for human labels ("Runs on"); `code` for data keys (`timeoutMinutes`), in monospace. */
  labelFont?: 'text' | 'code'
  /** The list's accessible name, when its context doesn't give one. */
  label?: string
  className?: string
}) {
  return (
    <dl className={className ? `pk-facts ${className}` : 'pk-facts'} data-label-font={labelFont} aria-label={label}>
      {children}
    </dl>
  )
}

/**
 * One row of `Facts`: its label, its value and, optionally, a muted note after the value (`meta`: "and 8 run steps"),
 * so a count or a note sits beside a label rather than alone on a line. A row that arrives or leaves as a whole takes
 * `change`: its label is marked in the change's hue, struck through when it leaves, and said in words.
 */
export function Fact({
  label,
  children,
  meta,
  change = 'unchanged',
  emphasis,
}: {
  label: ReactNode
  children?: ReactNode
  meta?: ReactNode
  change?: ChangeClassification
  /** How strongly `change` shows, 0 to 1; left out, the row follows the `--emphasis` of the item around it. */
  emphasis?: number
}) {
  const changed = change !== 'unchanged'
  const Label = change === 'removed' ? 'del' : change === 'added' ? 'ins' : 'span'
  return (
    <div className="pk-fact" style={emphasisStyle(emphasis)}>
      <dt>
        {changed ? (
          <Label className="pk-value-mark" data-change={change}>
            <span className="sr-only">{statusLabels[change]}: </span>
            {label}
          </Label>
        ) : (
          label
        )}
      </dt>
      <dd>
        {changed ? (
          <Label className="pk-value-mark" data-change={change}>
            {children}
          </Label>
        ) : (
          children
        )}
        {meta !== undefined && meta !== null && meta !== false && (
          <span className="pk-fact-meta" data-alone={hasContent(children) ? undefined : ''}>
            {meta}
          </span>
        )}
      </dd>
    </div>
  )
}

/** One item of a `ValueList`. */
export interface ValueItem {
  /** React key: unique within the list and stable across renders. */
  key: string
  /** What the item says: its value now (or, removed, its last value). */
  label: ReactNode
  /** The item's own change. Unchanged (the default) draws it plain. */
  change?: ChangeClassification | undefined
  /** A modified item's previous value: drawn struck through before `label`, with an arrow (`ValueChange variant="text"`). */
  was?: ReactNode
  /** Makes the item a selectable part (`data-entity-id`), with the list's `onSelect`. */
  entityId?: string | undefined
}

/**
 * A list of values whose items may arrive, leave or change, as text: comma-separated on a line by default, or one per
 * line (`layout="stack"`). An arrived item is in the added hue after a `+`, a removed one struck through in the removed
 * hue after a `−`, and a modified one its old value struck through, an arrow, then its new one; each fades with
 * `emphasis` (left out, the `--emphasis` of the item around it) and is said in words. No item is boxed: for a few
 * items a reader picks out or selects, such as tools or services, `display="chips"` draws them as chips instead
 * (`ChangePills`), keeping each item's change, sign, previous value and code font.
 */
export function ValueList({
  items,
  label,
  layout = 'inline',
  separator = 'comma',
  code = false,
  sign = true,
  display = 'text',
  emphasis,
  onSelect,
  selectedId,
  className,
}: {
  items: readonly ValueItem[]
  /** The list's accessible name. */
  label: string
  /** `inline` (the default): items on a line that wraps between them; `stack`: one per line. */
  layout?: 'inline' | 'stack'
  /** Between inline items: `comma` (the default), `dot` (a middle dot, for short tokens) or `none`. */
  separator?: 'comma' | 'dot' | 'none'
  /** Sets every item as code (an identifier, a version, a path), in the monospace font. */
  code?: boolean
  /** Puts each changed item's sign (`+`, `−`, `~`) before it, as a diff does (the default). */
  sign?: boolean
  /** `text` (the default), or `chips` for a few items a reader picks out or selects. */
  display?: 'text' | 'chips'
  /** How strongly changes show, 0 to 1; left out, the list follows the `--emphasis` of the item around it. */
  emphasis?: number
  onSelect?: ((id: string) => void) | undefined
  selectedId?: string | null | undefined
  className?: string
}) {
  if (display === 'chips') {
    // Chips wrap in a row, so `layout` and `separator` don't apply; everything else does.
    return (
      <Chips label={label} {...(className !== undefined ? {className} : {})}>
        {items.map(item => {
          const change = item.change ?? 'unchanged'
          const id = item.entityId
          return (
            <Chip
              key={item.key}
              label={
                change === 'modified' && item.was !== undefined ? (
                  <ValueChange layout="inline" code={code} before={item.was} after={item.label} />
                ) : (
                  item.label
                )
              }
              font={code ? 'code' : 'text'}
              change={change}
              sign={sign}
              {...(emphasis !== undefined ? {emphasis} : {})}
              {...(id !== undefined && onSelect ? {id, onSelect, selected: selectedId === id} : {})}
            />
          )
        })}
      </Chips>
    )
  }
  const text = (content: ReactNode) => (code ? <span {...identifierAttributes}>{content}</span> : content)
  return (
    <ul
      className={className ? `pk-value-list ${className}` : 'pk-value-list'}
      data-layout={layout}
      data-separator={layout === 'inline' ? separator : undefined}
      aria-label={label}
      style={emphasisStyle(emphasis)}
    >
      {items.map(item => {
        const change = item.change ?? 'unchanged'
        const id = item.entityId
        const value =
          change === 'modified' && item.was !== undefined ? (
            <ValueText before={text(item.was)} after={text(item.label)} />
          ) : change === 'unchanged' ? (
            text(item.label)
          ) : (
            <ValueMark change={change} sign={sign}>
              {text(item.label)}
            </ValueMark>
          )
        return (
          <li key={item.key} className="pk-value-item">
            {id !== undefined && onSelect ? (
              <button
                type="button"
                className={id === selectedId ? 'pk-value-select pk-part selected' : 'pk-value-select pk-part'}
                data-entity-id={id}
                aria-pressed={id === selectedId}
                onClick={event => {
                  event.stopPropagation()
                  onSelect(id)
                }}
              >
                {value}
              </button>
            ) : (
              value
            )}
          </li>
        )
      })}
    </ul>
  )
}

/**
 * One value marked with its own change, inline, as `ValueList` marks its items: its change's hue on the text, its sign
 * before it (`sign`), struck through when it leaves, said in words, fading with `emphasis` (or the item's around it).
 * Unchanged, it is the value alone.
 */
export function ValueMark({
  change = 'unchanged',
  sign = true,
  emphasis,
  children,
}: {
  change?: ChangeClassification
  sign?: boolean
  emphasis?: number
  children: ReactNode
}) {
  if (change === 'unchanged') return <>{children}</>
  const Tag = change === 'removed' ? 'del' : change === 'added' ? 'ins' : 'span'
  return (
    <Tag className="pk-value-mark" data-change={change} style={emphasisStyle(emphasis)}>
      <span className="sr-only">{statusLabels[change]}: </span>
      {sign && signs[change] && (
        <span className="pk-value-sign" aria-hidden="true">
          {signs[change]}
        </span>
      )}
      {children}
    </Tag>
  )
}
