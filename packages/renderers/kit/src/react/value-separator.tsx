// The separator between a `ValueList`'s inline items.
import type {ReactNode} from 'react'
import {contextAttribute, identifier as identifierAttributes} from '@githubnext/projections-renderer-sdk/presentation'
import type {TextFont} from './type.js'

/** How a `ValueList` lays out its items: on a line that wraps (`inline`), one per line (`stack`), or as prose lines (`lines`). */
export type ValueListLayout = 'inline' | 'stack' | 'lines'

/** What a `ValueList` draws between its inline items: a comma, a middle dot or nothing. */
export type ValueListSeparator = 'comma' | 'dot' | 'none'

/**
 * Whether an item holds its separator's place: in an inline list that separates its items, every item, the last too.
 * The separator belongs to the boundary between two items, not to the item before it, which may be last in another
 * revision (an unchanged item followed in the diff by a removed one). So an item's text is set as if a separator
 * follows it, drawn or not (its last word set whole, `BreakableText`'s `suffix`), and the parts an item draws never
 * depend on its neighbours: an unchanged item draws the same parts in the diff as in each revision on its own, and the
 * separator itself, marked as context, is left out where checks compare it across revisions.
 */
export function holdsSeparator(layout: ValueListLayout, separator: ValueListSeparator): boolean {
  return layout === 'inline' && separator !== 'none'
}

/** Whether an item has a separator after it: in an inline list that separates its items, every item but the last. */
export function drawsSeparator(layout: ValueListLayout, separator: ValueListSeparator, last: boolean): boolean {
  return holdsSeparator(layout, separator) && !last
}

/**
 * What follows an inline `ValueList` item but the last: a comma, a middle dot or nothing (`separator`), drawn in the
 * item, after its value, and kept on the value's last line (`pk-value-item`'s `white-space`), so it never sits alone on
 * a line. It is punctuation between items, not part of the item it follows, which may be last in another revision, so
 * it is marked as context (`contextAttribute`) and checks that compare an item across revisions leave it out. It is
 * list punctuation, drawn in the prose font even after a code item (facts.css), unless it is part of the value as
 * source code says it (`font="code"`, a language's own literal syntax), drawn as code.
 */
export function ValueSeparator({
  layout,
  separator,
  last,
  font = 'text',
}: {
  layout: ValueListLayout
  separator: ValueListSeparator
  last: boolean
  /** `text` (the default): list punctuation in the prose font; `code`: part of the value as source code says it. */
  font?: TextFont
}) {
  const text = separatorText(layout, separator, last)
  if (!text) return null
  return (
    <span
      className="pk-value-separator"
      aria-hidden="true"
      {...{[contextAttribute]: ''}}
      {...(font === 'code' ? identifierAttributes : {})}
    >
      {text}
    </span>
  )
}

/**
 * The text an item's separator draws (`ValueSeparator`): a comma, a no-break space and a middle dot, or nothing where it
 * has none. What sets the item's last word whole beside it (`BreakableText`'s `suffixLength`) counts its characters.
 */
export function separatorText(layout: ValueListLayout, separator: ValueListSeparator, last: boolean): string {
  if (!drawsSeparator(layout, separator, last)) return ''
  return separator === 'comma' ? ',' : '\u00a0·'
}

/**
 * Whether an item draws its separator inside the text it ends with (`BreakableText`'s `suffix`), in its last word, set
 * whole, so the word is cut short where the line is too narrow for both rather than the separator running past the
 * line's edge: an item that ends in text (`last`, a modified item's new value). A removed item's separator is struck
 * through with it, as removing an item from a list removes its comma. Any other item's follows its value, in the same
 * box (in its button when it is selectable), never the edge of a box as wide as the line.
 */
export function separatorInside(last: ReactNode): boolean {
  return typeof last === 'string'
}
