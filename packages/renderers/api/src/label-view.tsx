// A declaration's label as the list draws it: in the code font whole, or run by run as its extractor declared it.
import type {Entity} from '@githubnext/projections-schemas'
import {identifier, labelRuns, runsFormat} from '@githubnext/projections-renderer-sdk/presentation'
import {Identifier, LabelText} from '@githubnext/projections-renderer-kit/react'

/**
 * Whether a declaration's label is code whole, as an undeclared one is: set as one identifier. A label its extractor
 * declares in words, or as runs of words and code (an operation's `GET` before its path), is set run by run
 * (`LabelText`). No vocabulary applies to `api/v0`, so an item's own declaration is all there is.
 */
export const inCode = (entity: Entity): boolean => runsFormat(labelRuns(entity)) === 'code'

/** A declaration's label in its list: as text when code whole (its button sets the code font), else run by run. */
export function DeclarationLabel({entity}: {entity: Entity}) {
  return inCode(entity) ? entity.label : <LabelText runs={labelRuns(entity)} />
}

/** A relabelled declaration's previous label, struck through and cut short, in its fonts. */
export function PreviousLabel({previous}: {previous: Entity}) {
  if (inCode(previous)) {
    return (
      <Identifier truncate title={previous.label}>
        <del>{previous.label}</del>
      </Identifier>
    )
  }
  return (
    <del>
      <LabelText runs={labelRuns(previous)} truncate="end" />
    </del>
  )
}

/** The font a declaration's button sets: the code font for a qualified name or a label in code whole, else none. */
export function declarationFont(entity: Entity, qualified: string | undefined): Record<string, string> {
  return qualified !== undefined || inCode(entity) ? identifier : {}
}
