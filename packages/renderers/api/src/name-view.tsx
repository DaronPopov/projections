// A declaration's name as its row draws it: the button that selects it.
import type {HTMLAttributes} from 'react'
import type {Entity} from '@githubnext/projections-schemas'
import {identifier} from '@githubnext/projections-renderer-sdk/presentation'
import {BreakableText} from '@githubnext/projections-renderer-kit/react'
import {DeclarationLabel, declarationFont} from './label-view.js'

/**
 * A declaration's name, the button that selects it: its compact row's `qualified` name, else its `label` in its
 * declared format (`DeclarationLabel`), cut at its end where its column is too narrow. A compact name (`api-compact-name`) wraps onto as many lines as it needs, broken
 * where the kit's `BreakableText` breaks data text (after `.` and `, `, before a camelCase word or an argument list's
 * `(`), unless its row would otherwise be one line: there `useNameCuts` marks it a density cut, which the stylesheet
 * draws on one line, cut with an ellipsis. Its markup is the same either way, so which one a row draws, which follows
 * its layout (the width a comparison's status column leaves it), never changes its text or paint, and an unchanged
 * row reads the same in every comparison. Its whole name is its tooltip.
 */
export function DeclarationName({
  entity,
  qualified,
  select,
  onClick,
}: {
  entity: Entity
  qualified: string | undefined
  /** The SDK's selection attributes (`useSelectControl`). */
  select: HTMLAttributes<HTMLButtonElement>
  onClick: () => void
}) {
  if (qualified !== undefined) {
    return (
      <button type="button" className="entity-link api-compact-name" {...identifier} title={qualified} {...select} onClick={onClick}>
        <BreakableText text={qualified} />
      </button>
    )
  }
  return (
    <button
      type="button"
      className="entity-link pk-truncate"
      {...declarationFont(entity, undefined)}
      title={entity.label}
      {...select}
      onClick={onClick}
    >
      <DeclarationLabel entity={entity} />
    </button>
  )
}
