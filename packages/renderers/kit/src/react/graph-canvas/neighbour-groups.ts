// The graph canvas's neighbour groups: a card's unchanged neighbours that nothing else in the Changes scope needs, drawn
// as one card that counts them and opens in place (`connectingContext`, `ScopeView.groups`).
import {useMemo, useState} from 'react'
import type {Entity} from '@githubnext/projections-schemas'
import type {GraphAnchor, GraphCanvasProps} from './props.js'

/**
 * The canvas's props with the Changes scope's neighbour groups drawn as cards (`ScopeView.groups`): a group's card and
 * its link to its anchor are synthetic (they stand for no one item of the host's), its card is compact (one quiet line,
 * `GraphCanvasProps.compact`: an unchanged group has no status to show), named `Show 3 unchanged packages` or, open,
 * `Hide 3 unchanged packages`, and activating it, or its link, opens it
 * (`ScopeView.expand`) or folds it again (`ScopeView.collapse`), keeping the card where it was on screen while its
 * members fade in or out around it (`GraphAnchor`, until the renderer passes an anchor of its own). The props pass
 * through unchanged without groups.
 */
export function useNeighbourGroups(props: GraphCanvasProps): GraphCanvasProps {
  const scope = props.scope
  const groups = scope?.groups
  // The group card last activated, and the renderer's own anchor then: a newer one of the renderer's wins.
  const [activated, setActivated] = useState<{anchor: GraphAnchor; over: GraphAnchor | undefined}>()
  const anchor = activated && activated.over === props.anchor ? activated.anchor : props.anchor
  return useMemo(() => {
    if (!scope || groups === undefined || groups.size === 0) return props
    // A group's card, or its link (`groupRows`), opens the group.
    const groupOf = (id: string) => {
      const card = id.replace(/:link$/u, '')
      return groups.has(card) ? card : undefined
    }
    const {synthetic, syntheticAction, compact, onSelect} = props
    return {
      ...props,
      ...(anchor ? {anchor} : {}),
      synthetic: (id: string) => groupOf(id) !== undefined || (synthetic?.(id) ?? false),
      syntheticAction: (entity: Entity) => {
        if (!groups.has(entity.id)) return syntheticAction?.(entity)
        const open = entity.data?.open === true
        return {label: open ? `Hide ${entity.label.replace(/^Unchanged: /u, '')}` : `Show ${entity.label}`, expanded: open}
      },
      compact: (id: string) => groups.has(id) || (compact?.(id) ?? false),
      onSelect: (id: string | null) => {
        const group = id === null ? undefined : groupOf(id)
        if (group === undefined) {
          onSelect(id)
          return
        }
        const open = props.model.entities.some(row => row.id === group && (row.after ?? row.before)?.data?.open === true)
        setActivated({anchor: {from: group, to: group}, over: props.anchor})
        if (open) scope.collapse([group])
        else scope.expand([group])
      },
    }
  }, [props, scope, groups, anchor])
}
