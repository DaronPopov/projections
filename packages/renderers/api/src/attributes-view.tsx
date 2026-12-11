import {Fragment, useMemo, type ReactNode} from 'react'
import type {Entity} from '@githubnext/projections-schemas'
import {identifier, type EntityChange} from '@githubnext/projections-renderer-sdk/presentation'
import {attributeChanges, type AttributeChange} from './model.js'
import {segmentElement} from './runs.js'
import {signatureSegments, type Side} from './signature.js'

/** One attribute: its name, then its value as code, or the runs of a changed value. */
function AttributeItem({change, children}: {change: AttributeChange; children: ReactNode}) {
  return (
    <span className="api-attribute" {...(change.quiet ? {'data-quiet': ''} : {})}>
      <span className="api-attribute-name">{change.name}</span> <code className="api-attribute-value">{children}</code>
    </span>
  )
}

/** One attribute as a row shows it: its own revision's value, or in the diff, its change. */
function Attribute({change, own, marked}: {change: AttributeChange; own: Side | undefined; marked: boolean}) {
  if (own) {
    const value = change[own] ?? ''
    return <AttributeItem change={change}>{marked && change.status !== 'unchanged' ? <mark>{value}</mark> : value}</AttributeItem>
  }
  if (change.status === 'added' || change.status === 'removed') {
    const Mark = change.status === 'added' ? 'ins' : 'del'
    return (
      <Mark className="api-attribute-change" data-change-hue={change.status}>
        <span className="sr-only">{change.status === 'added' ? 'Added: ' : 'Removed: '}</span>
        <AttributeItem change={change}>{change.after ?? change.before}</AttributeItem>
      </Mark>
    )
  }
  if (change.status === 'modified') {
    return (
      <AttributeItem change={change}>
        <span className="sr-only">
          changed from “{change.before}” to “{change.after}”
        </span>
        <span aria-hidden="true">{signatureSegments(change.before ?? '', change.after ?? '').map(segmentElement)}</span>
      </AttributeItem>
    )
  }
  return <AttributeItem change={change}>{change.after ?? change.before}</AttributeItem>
}

/**
 * A declaration's attributes after its signature (`data.attributes`): its security, the extensions its extractor keeps
 * and, quieter, its types' details (`format`, `pattern`). In the diff an attribute only one revision has is struck out
 * or underlined whole, and a changed value shows its removed and added runs in place, as the signature does; a pane marks
 * the attributes the other revision lacks or gives another value. A quiet attribute's change is drawn with less
 * emphasis, so a changed pattern never dominates its row. A row the comparison counts unchanged marks nothing.
 */
export function Attributes({row, side, emphasized}: {row: EntityChange<Entity>; side?: Side | undefined; emphasized: boolean}) {
  const changes = useMemo(() => attributeChanges(row.before, row.after), [row.before, row.after])
  // A row the comparison counts unchanged (its attributes differ only within a volatile tolerance) shows its own
  // revision's attributes, unmarked.
  const settled = row.status === 'unchanged'
  const ownSide = () => {
    if (side) return side
    if (!settled) return undefined
    return row.after ? 'after' : 'before'
  }
  const own = ownSide()
  const marked = emphasized && !settled
  const shown = own ? changes.filter(change => change[own] !== undefined) : changes
  if (!shown.length) return null
  return (
    <span className="api-attributes" {...identifier}>
      {shown.map((change, index) => (
        // A space between attributes, which the flex layout doesn't draw: a line breaks between them as between words.
        <Fragment key={change.name}>
          {index > 0 && ' '}
          <Attribute change={change} own={own} marked={marked} />
        </Fragment>
      ))}
    </span>
  )
}
