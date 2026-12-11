import type {ReactNode} from 'react'
import {changedValue, identifier as identifierAttributes} from '@githubnext/projections-renderer-sdk/presentation'
import {statusLabels, type ChangeClassification, type Pane} from '../emphasis.js'
import {formatValue, listMembers, type ListMembers} from '../diff/lines.js'
import {cutChange} from '../cut.js'
import {cutBoth, excerptMark, MemberChange, scalarList, type Cut, type Scalar} from './value-change-parts.js'
import {breakable} from './breakable.js'
import {CodeValue} from './code-value.js'
import {Chip} from './chip.js'
import {Chips} from './chips.js'
import {useHeldPane} from './shell/frame.js'
import {changePaint} from './value-mark.js'
import type {TextFont} from './type.js'
import {valueChangeLimit} from '../constants.js'
export {valueChangeLimit} from '../constants.js'

const present = (value: ReactNode) => value !== undefined && value !== null && value !== false

/**
 * A value change as a held pane shows it: only its side's value, in its change's hue (modified when both sides have
 * one, else removed in Before or added in After), or nothing when its side has none.
 */
function paneValue(before: ReactNode, after: ReactNode, pane: Pane): {value: ReactNode; change: ChangeClassification} | undefined {
  const value = pane === 'before' ? before : after
  if (!present(value)) return undefined
  return {value, change: present(before) && present(after) ? 'modified' : pane === 'before' ? 'removed' : 'added'}
}

/**
 * A value that changed: the old one struck through in a removed pill, then
 * the new one in an added pill, stacked (the default) or on one line with an
 * arrow. Assistive technology reads "was …, now …". A missing side shows
 * only the other pill. `font="code"` marks the values as code (a type, a
 * version, a path, an expression), in the monospace font; the UI font is the
 * default, for values in words. `variant="text"` draws the same change as
 * text, with no pills: the old value struck through in the removed hue, an
 * arrow, then the new one in the added hue (always on one line); use it in
 * key-value lists and running text, where pills would be loud. A held pane shows only its side's value, in its
 * change's hue (modified when both sides have one), struck through nowhere. A text value wraps only between its words
 * (`BreakableText`).
 *
 * It is the kit's one way to show a changed attribute. A string longer than `limit` characters is cut at a word or
 * identifier boundary with an ellipsis (`cutAtBreak`), from the word where two long values first differ when what they
 * share would hide it (`cutChange`), whole in its tooltip and in the host's details. Two lists of
 * strings, numbers or booleans show the members the list gained and lost (`listMembers`), each by name, rather than
 * the two lists whole; a list whose members only moved shows whole. In diff mode it marks what it draws as a changed
 * value (`data-projections-changed-value`), which the `changes-shown` check looks for.
 */
export function ValueChange({
  before,
  after,
  layout = 'stacked',
  font,
  code = false,
  variant = 'pills',
  limit = valueChangeLimit,
  members: given,
  className,
}: {
  /** The old value: text or any node, or a list of strings, numbers or booleans. */
  before?: ReactNode | readonly Scalar[]
  /** The new value: text or any node, or a list of strings, numbers or booleans. */
  after?: ReactNode | readonly Scalar[]
  layout?: 'stacked' | 'inline'
  /** `text` (the default) for values in words; `code` for code (a type, a version, a path), in the monospace font. */
  font?: TextFont
  /** The older spelling of `font="code"`, kept for renderers written before `font`. */
  code?: boolean
  /** `pills` (the default): each side in its own pill; `text`: plain text in the change hues. */
  variant?: 'pills' | 'text'
  /** Most characters a string value shows (48 by default); `false` shows it whole. */
  limit?: number | false
  /**
   * A list's change as the members it gained and lost, worked out already (a `FieldLine`'s `members`): drawn instead of
   * `before` and `after` outside a held pane, which shows its side's value.
   */
  members?: ListMembers | undefined
  className?: string
}) {
  const pane = useHeldPane()
  const isCode = (font ?? (code ? 'code' : 'text')) === 'code'
  const lists = scalarList(before) && scalarList(after)
  const members = pane ? undefined : (given ?? (lists ? listMembers(before, after) : undefined))
  if (members) return <MemberChange members={members} variant={variant} code={isCode} limit={limit} className={className} />
  // Lists read as their members, comma-separated; as JSON where that would read the same for different members (`1`, `'1'`).
  const listed = (value: readonly Scalar[]) => value.map(item => formatValue(item)).join(', ')
  const ambiguous = lists && listed(before) === listed(after) && JSON.stringify(before) !== JSON.stringify(after)
  const asRead = (value: ReactNode | readonly Scalar[]): ReactNode =>
    scalarList(value) ? (ambiguous ? JSON.stringify(value) : listed(value)) : value
  const [was, now] = cutBoth(asRead(before), asRead(after), limit)
  const has = present
  const label = isCode ? identifierAttributes : {}
  if (pane && variant === 'pills') {
    const shown = paneValue(was.shown, now.shown, pane)
    if (!shown) return null
    const whole = pane === 'before' ? was.whole : now.whole
    return (
      <span className={`pk-value-change${className ? ` ${className}` : ''}`} data-layout={layout}>
        <span className="pk-change-pill" data-change={shown.change} title={whole} {...excerptMark(pane === 'before' ? was : now)}>
          <span className="sr-only">{statusLabels[shown.change]}: </span>
          <span className="pk-label" {...label}>
            {breakable(shown.value, {title: whole})}
          </span>
        </span>
      </span>
    )
  }
  if (variant === 'text') {
    // Each side as text: code whole (`CodeValue`) or words, with its whole value as its title where it is cut.
    const text = (side: Cut) => {
      const {shown, whole, excerpt} = side
      if (!has(shown)) return undefined
      const mark = excerptMark(side)
      if (isCode) {
        const value = <CodeValue title={whole}>{breakable(shown, {title: whole})}</CodeValue>
        return excerpt ? <span {...mark}>{value}</span> : value
      }
      return (
        <span title={whole} {...mark}>
          {breakable(shown, {title: whole})}
        </span>
      )
    }
    return <ValueText before={text(was)} after={text(now)} {...(className !== undefined ? {className} : {})} />
  }
  return (
    <span className={`pk-value-change${className ? ` ${className}` : ''}`} data-layout={layout} {...changedValue}>
      {has(was.shown) && (
        <del className="pk-change-pill" data-change="removed" title={was.whole} {...excerptMark(was)}>
          <span className="sr-only">was </span>
          <span className="pk-label" {...label}>
            {breakable(was.shown, {title: was.whole})}
          </span>
        </del>
      )}
      {has(was.shown) && has(now.shown) && layout === 'inline' && (
        // Trimmed to its capitals as the pills' values are, so on a row's surface it centres as they do.
        <span className="pk-value-arrow pk-label" aria-hidden="true">
          →
        </span>
      )}
      {has(now.shown) && (
        <ins className="pk-change-pill" data-change="added" title={now.whole} {...excerptMark(now)}>
          <span className="sr-only">{has(was.shown) ? ', now ' : 'now '}</span>
          <span className="pk-label" {...label}>
            {breakable(now.shown, {title: now.whole})}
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
 * `identifier`) for code values such as versions. A held pane draws only its
 * side's value, in the modified hue.
 */
export function SvgValueChange({
  before: wholeBefore,
  after: wholeAfter,
  x,
  y,
  anchor = 'start',
  limit = valueChangeLimit,
  className,
  ...rest
}: {
  before: string
  after: string
  x: number
  y: number
  anchor?: 'start' | 'middle' | 'end'
  /** Most characters each value shows (48 by default), cut as `ValueChange` cuts them; `false` shows them whole. */
  limit?: number | false
  className?: string
} & Record<`data-${string}`, string>) {
  const pane = useHeldPane()
  const [before, after] = limit === false ? [wholeBefore, wholeAfter] : cutChange(wholeBefore, wholeAfter, limit)
  // What was cut, whole, for the line's tooltip.
  const whole = before !== wholeBefore || after !== wholeAfter ? `${wholeBefore} → ${wholeAfter}` : undefined
  if (pane) {
    return (
      <text x={x} y={y} textAnchor={anchor} className={`pk-svg-value-change${className ? ` ${className}` : ''}`} {...rest}>
        {(pane === 'before' ? before !== wholeBefore : after !== wholeAfter) && (
          <title>{pane === 'before' ? wholeBefore : wholeAfter}</title>
        )}
        <tspan className="pk-svg-own" data-change-hue="modified">
          {pane === 'before' ? before : after}
        </tspan>
      </text>
    )
  }
  return (
    <text x={x} y={y} textAnchor={anchor} className={`pk-svg-value-change${className ? ` ${className}` : ''}`} {...changedValue} {...rest}>
      {whole && <title>{whole}</title>}
      <tspan className="pk-svg-was">{before}</tspan>
      <tspan className="pk-svg-arrow"> → </tspan>
      <tspan className="pk-svg-now">{after}</tspan>
    </text>
  )
}

/**
 * A value that changed in place, as text: the old one struck through in the removed hue, an arrow, then the new one
 * in the added hue, with no pills. `ValueChange variant="text"` is this. A held pane shows only its side's value, in
 * its change's hue (modified when both sides have one), struck through nowhere. A text value wraps only between its
 * words (`BreakableText`).
 */
export function ValueText({
  before,
  after,
  className,
  paint = true,
}: {
  before?: ReactNode
  after?: ReactNode
  className?: string
  /** Paints the change in its hues (the default); `false` says it in words and the strike alone (`changePaint`). */
  paint?: boolean
}) {
  const has = present
  const pane = useHeldPane()
  if (pane) {
    const shown = paneValue(before, after, pane)
    if (!shown) return null
    return (
      <span className={className ? `pk-value-change ${className}` : 'pk-value-change'} data-variant="text">
        <span className="pk-value-mark" {...changePaint(shown.change, paint)}>
          <span className="sr-only">{statusLabels[shown.change]}: </span>
          {breakable(shown.value)}
        </span>
      </span>
    )
  }
  return (
    <span className={className ? `pk-value-change ${className}` : 'pk-value-change'} data-variant="text" {...changedValue}>
      {has(before) && (
        <del className="pk-value-mark" {...changePaint('removed', paint)}>
          <span className="sr-only">was </span>
          {breakable(before)}
        </del>
      )}
      {has(before) && has(after) && (
        <span className="pk-value-arrow" aria-hidden="true">
          →
        </span>
      )}
      {has(after) && (
        <ins className="pk-value-mark" {...changePaint('added', paint)}>
          <span className="sr-only">{has(before) ? ', now ' : 'now '}</span>
          {breakable(after)}
        </ins>
      )}
    </span>
  )
}
