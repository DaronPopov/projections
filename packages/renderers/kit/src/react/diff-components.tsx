import type {ReactNode} from 'react'
import {identifier as identifierAttributes} from '@githubnext/projections-renderer-sdk/presentation'
import {Chip, Chips} from './chip.js'

/**
 * A value that changed: the old one struck through in a removed pill, then
 * the new one in an added pill, stacked (the default) or on one line with an
 * arrow. Assistive technology reads "was …, now …". A missing side shows
 * only the other pill. `code` marks the values as identifiers (a type, a
 * version), in the monospace font. `variant="text"` draws the same change as
 * text, with no pills: the old value struck through in the removed hue, an
 * arrow, then the new one in the added hue (always on one line); use it in
 * key-value lists and running text, where pills would be loud.
 */
export function ValueChange({
  before,
  after,
  layout = 'stacked',
  code = false,
  variant = 'pills',
  className,
}: {
  before?: ReactNode
  after?: ReactNode
  layout?: 'stacked' | 'inline'
  code?: boolean
  /** `pills` (the default): each side in its own pill; `text`: plain text in the change hues. */
  variant?: 'pills' | 'text'
  className?: string
}) {
  const has = (value: ReactNode) => value !== undefined && value !== null && value !== false
  const label = code ? identifierAttributes : {}
  if (variant === 'text') {
    const text = (value: ReactNode) => (has(value) ? <span {...label}>{value}</span> : undefined)
    return <ValueText before={text(before)} after={text(after)} {...(className !== undefined ? {className} : {})} />
  }
  return (
    <span className={`pk-value-change${className ? ` ${className}` : ''}`} data-layout={layout}>
      {has(before) && (
        <del className="pk-change-pill" data-change="removed">
          <span className="sr-only">was </span>
          <span className="pk-label" {...label}>
            {before}
          </span>
        </del>
      )}
      {has(before) && has(after) && layout === 'inline' && (
        <span className="pk-value-arrow" aria-hidden="true">
          →
        </span>
      )}
      {has(after) && (
        <ins className="pk-change-pill" data-change="added">
          <span className="sr-only">{has(before) ? ', now ' : 'now '}</span>
          <span className="pk-label" {...label}>
            {after}
          </span>
        </ins>
      )}
    </span>
  )
}

/** One pill of a `ChangePills` list. */
export interface PillItem {
  /** React key for the pill: unique within the list and stable across renders. */
  key: string
  /** The pill's content. */
  label: ReactNode
  /** Changed pills carry a sign (+, − or ~) and their hue; unchanged ones are plain. */
  change?: 'added' | 'removed' | 'modified' | 'unchanged'
  /** Makes the pill a selectable part (`data-entity-id`), activated with `onSelect`. */
  entityId?: string
}

/**
 * A list whose items arrive, leave or change, as chips (`Chip`): added ones with `+` in the added hue, removed ones
 * with `−` struck through in the removed hue, modified ones with `~` in the modified hue, and unchanged ones plain, for
 * context. Each says its change to assistive technology. Pills with an `entityId` are buttons that select it.
 */
export function ChangePills({
  items,
  label,
  onSelect,
  selectedId,
  className,
}: {
  items: readonly PillItem[]
  /** The list's accessible name. */
  label: string
  onSelect?: ((id: string) => void) | undefined
  selectedId?: string | null | undefined
  className?: string
}) {
  return (
    <Chips label={label} className={className}>
      {items.map(item => (
        <Chip
          key={item.key}
          label={item.label}
          font="text"
          change={item.change ?? 'unchanged'}
          sign
          {...(item.entityId !== undefined && onSelect ? {id: item.entityId, onSelect, selected: selectedId === item.entityId} : {})}
        />
      ))}
    </Chips>
  )
}

/**
 * `ValueChange` inside SVG: one text line at `x`, `y` (the baseline) with
 * the old value struck through in the removed hue, an arrow, then the new
 * value in the added hue. Pass identifier attributes (the SDK's
 * `identifier`) for code values such as versions.
 */
export function SvgValueChange({
  before,
  after,
  x,
  y,
  anchor = 'start',
  className,
  ...rest
}: {
  before: string
  after: string
  x: number
  y: number
  anchor?: 'start' | 'middle' | 'end'
  className?: string
} & Record<`data-${string}`, string>) {
  return (
    <text x={x} y={y} textAnchor={anchor} className={`pk-svg-value-change${className ? ` ${className}` : ''}`} {...rest}>
      <tspan className="pk-svg-was">{before}</tspan>
      <tspan className="pk-svg-arrow"> → </tspan>
      <tspan className="pk-svg-now">{after}</tspan>
    </text>
  )
}

/**
 * A value that changed in place, as text: the old one struck through in the removed hue, an arrow, then the new one
 * in the added hue, with no pills. `ValueChange variant="text"` is this.
 */
export function ValueText({before, after, className}: {before?: ReactNode; after?: ReactNode; className?: string}) {
  const has = (value: ReactNode) => value !== undefined && value !== null && value !== false
  return (
    <span className={className ? `pk-value-change ${className}` : 'pk-value-change'} data-variant="text">
      {has(before) && (
        <del className="pk-value-mark" data-change="removed">
          <span className="sr-only">was </span>
          {before}
        </del>
      )}
      {has(before) && has(after) && (
        <span className="pk-value-arrow" aria-hidden="true">
          →
        </span>
      )}
      {has(after) && (
        <ins className="pk-value-mark" data-change="added">
          <span className="sr-only">{has(before) ? ', now ' : 'now '}</span>
          {after}
        </ins>
      )}
    </span>
  )
}
