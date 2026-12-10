// The canvas's compact cards (`GraphCanvasProps.compact`): each one's size and label as drawn, from its row.
import type {Entity} from '@githubnext/projections-schemas'
import type {ComparisonModel} from '../../model.js'
import {hasIcon} from '../../card-icons.js'
import {compactCard, type CompactCard} from '../../graph-canvas/compact-card.js'
import type {GraphCanvasProps} from './props.js'

/** Each compact card's size and label (`compactCard`), by its row's ID; empty when the canvas draws none compact. */
export function compactCards(
  model: ComparisonModel,
  props: Pick<GraphCanvasProps, 'compact' | 'icon' | 'syntheticAction'>,
  textScale: number,
): ReadonlyMap<string, CompactCard> {
  const {compact} = props
  if (!compact) return new Map()
  const cards = new Map<string, CompactCard>()
  for (const row of model.entities) {
    const entity: Entity | undefined = row.after ?? row.before
    if (!entity || !compact(row.id)) continue
    const expander = props.syntheticAction?.(entity)?.expanded !== undefined
    cards.set(row.id, compactCard({label: entity.label, icon: hasIcon(row, props.icon), expander, textScale}))
  }
  return cards
}
