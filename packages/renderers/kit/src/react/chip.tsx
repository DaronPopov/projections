// A chip: one small item as a pill (a category dot, a label, trailing content), its change painted, signed or said in a
// status tab under it, and `Chips`, a wrapping list of them that keeps room for those tabs.
import {Children, type ReactNode} from 'react'
import {identifier as identifierAttributes} from '@githubnext/projections-renderer-sdk/presentation'
import {classifyChange, describeChange, statusLabels, type ChangeClassification} from '../emphasis.js'
import type {StatusChange} from '../svg-status.js'
import {toneAttributes, type Tone} from '../tone.js'
import {StatusTab} from './status-tab.js'

const signs: Partial<Record<ChangeClassification, string>> = {added: '+', removed: '−', modified: '~', renamed: '~'}

/** Props of `Chip`. */
export interface ChipProps {
  /** What the chip names. */
  label: ReactNode
  /** `code` (the default) sets the label in the monospace font as an identifier; `text` keeps the UI font. */
  font?: 'code' | 'text' | undefined
  /** The chip's own change. Unchanged (the default) draws it plain. */
  change?: ChangeClassification | undefined
  /**
   * Paints the change: the chip's edge and fill in its hue (the default). Turn it off for a chip that arrives or
   * leaves with an item already marked around it, so change colors never nest; its sign and words still say it.
   */
  paint?: boolean | undefined
  /** Puts the change's sign (`+`, `−`, `~`) before the label, as a diff does. */
  sign?: boolean | undefined
  /**
   * How strongly the change is shown (`RendererProps.emphasis`), 0 to 1: the hue and the status tab fade with it. Left
   * out, the chip follows the `--emphasis` of the item around it (fully shown when there is none).
   */
  emphasis?: number | undefined
  /**
   * A status tab hanging under the chip (`StatusTab`), for its change in words; keep its room with `<Chips tabs>`. The
   * chip reserves the tab's width from `status`, so the chip's width doesn't change as the tab fades in or out. Pass
   * `status` to every chip in a comparison at every progress, including the endpoints: either the item's change row
   * or `{status: 'unchanged'}` (which reserves nothing and shows no tab). Passing `status` only while a change is
   * visible makes the chip narrow when the tab disappears.
   */
  status?: StatusChange | undefined
  /** A category's color (a CSS color, such as `useCategories`' `color(key)`), as a dot before the label. */
  dot?: string | undefined
  /**
   * The dot's category key, set as `data-projections-category` (as `Swatch` does) so renderer checks treat the dot as
   * a category color rather than change paint. Pass it whenever the dot's color comes from a palette ranked over both
   * revisions (`useCategories`, `categoriesOf`): the checks compare the key, not the color, which re-ranking changes.
   * When omitted, the key is the `dot` color itself, which holds only for a color fixed per category.
   */
  category?: string | undefined
  /** How much the chip asks for attention apart from its change (`Tone`). */
  tone?: Tone | undefined
  /** What follows the label: a count, a note. */
  children?: ReactNode
  /** Makes the chip a button that selects this ID (`data-entity-id`), with `onSelect`. */
  id?: string | undefined
  /** Whether the host has selected the chip's item (`RendererProps.selectedId`). */
  selected?: boolean | undefined
  /** Selects the chip's item (`RendererProps.onSelect`). */
  onSelect?: ((id: string) => void) | undefined
  /**
   * Marks the chip as a ring unit of its own (`data-projections-unit`), for a chip that is an item. By default a
   * selectable chip is a part (`pk-part`) of the unit around it.
   */
  unit?: boolean | undefined
  /** Extra words for assistive technology, after the label. */
  description?: string | undefined
  /** More classes on the chip. */
  className?: string | undefined
}

/**
 * One small item as a pill: an optional category dot, its label (monospace by default) and trailing content, in a
 * neutral edge. A changed chip is painted in its change's hue (fading with `emphasis`), struck through when removed,
 * and can carry its sign and a status tab; assistive technology hears its change in words. With `id` and `onSelect`
 * it is a button that selects the item.
 */
export function Chip({
  label,
  font = 'code',
  change = 'unchanged',
  paint = true,
  sign = false,
  emphasis,
  status,
  dot,
  category,
  tone,
  children,
  id,
  selected = false,
  onSelect,
  unit = false,
  description,
  className,
}: ChipProps) {
  const changed = change !== 'unchanged'
  // What assistive technology hears: the status tab's words when there is one (it is hidden from it), else the change.
  const said = status && classifyChange(status) !== 'unchanged' ? describeChange(status) : changed ? statusLabels[change] : undefined
  const painted = changed && paint
  const classes = ['pk-chip', id !== undefined && !unit && 'pk-part', selected && 'selected', className].filter(Boolean).join(' ')
  // The chip's own emphasis, else the item's around it.
  const style: Record<string, number> | undefined = emphasis === undefined ? undefined : {'--emphasis': emphasis}
  const attributes = {
    className: classes,
    ...(painted ? {'data-change': change} : {}),
    ...(changed ? {'data-chip-change': change} : {}),
    ...(id !== undefined ? {'data-entity-id': id} : {}),
    ...(unit ? {'data-projections-unit': ''} : {}),
    // Without its own emphasis, a chip's status tab fades with the item's around it, as its paint does.
    ...(status && emphasis === undefined ? {'data-chip-inherits': ''} : {}),
    style,
  }
  const content = (
    <>
      {status && (
        <span className="pk-chip-reserve" aria-hidden="true">
          <StatusTab change={status} emphasis={0} measure />
        </span>
      )}
      <span className="pk-chip-body">
        {dot !== undefined && (
          <span className="pk-chip-dot" data-projections-category={category ?? dot} style={{background: dot}} aria-hidden="true" />
        )}
        {sign && signs[change] && (
          <span className="pk-chip-sign pk-label" aria-hidden="true">
            {signs[change]}
          </span>
        )}
        {said && <span className="sr-only">{said}: </span>}
        <span className="pk-chip-label pk-label" {...(font === 'code' ? identifierAttributes : {})} {...toneAttributes(tone)}>
          {label}
        </span>
        {Children.toArray(children).some(child => child !== '') && <span className="pk-chip-trailing pk-label">{children}</span>}
        {description && <span className="sr-only">, {description}</span>}
      </span>
      {status && <StatusTab change={status} emphasis={emphasis ?? 1} />}
    </>
  )
  if (id !== undefined && onSelect) {
    return (
      <button
        type="button"
        {...attributes}
        aria-pressed={selected}
        onClick={event => {
          event.stopPropagation()
          onSelect(id)
        }}
      >
        {content}
      </button>
    )
  }
  return <span {...attributes}>{content}</span>
}

/**
 * Chips in a wrapping list, each a list item. `tabs` keeps a status tab's room under every line, so nothing moves
 * when a chip's status appears.
 */
export function Chips({
  children,
  label,
  tabs = false,
  className,
}: {
  children: ReactNode
  /** The list's accessible name. */
  label: string
  tabs?: boolean | undefined
  className?: string | undefined
}) {
  return (
    <ul className={['pk-chips', className].filter(Boolean).join(' ')} aria-label={label} {...(tabs ? {'data-tabs': ''} : {})}>
      {Children.map(children, child =>
        child === null || child === undefined || child === false ? null : <li className="pk-chip-item">{child}</li>,
      )}
    </ul>
  )
}
