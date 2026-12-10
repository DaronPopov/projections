// The graph canvas's neighbour groups: a card's unchanged neighbours that nothing else in the Changes scope needs, drawn
// as one card that counts them and opens in place (`connectingContext`, `ScopeView.groups`).
import {useMemo, useState} from 'react'
import type {Entity} from '@githubnext/projections-schemas'
import type {GraphAnchor, GraphCanvasProps} from './props.js'
import {isNeighbourGroup} from '../../scope-neighbourhood.js'

/**
 * The canvas's props with the Changes scope's neighbour groups drawn as cards (`ScopeView.groups`): a group's card and
 * its link to its anchor are synthetic (they stand for no one item of the host's), its card is compact (one quiet line,
 * `GraphCanvasProps.compact`: an unchanged group has no status to show), named `Show 3 unchanged packages` or, open,
 * `Hide 3 unchanged packages`, and activating it, or its link, opens it
 * (`ScopeView.expand`) or folds it again (`ScopeView.collapse`), keeping the card where it was on screen while its
 * members fade in or out around it (`GraphAnchor`, until the renderer passes an anchor of its own). A group card fading
 * out of a view that no longer has it is still drawn as one, and activates nothing.
 */
export function useNeighbourGroups(props: GraphCanvasProps): GraphCanvasProps {
  const scope = props.scope
  const groups = scope?.groups
  // The group card last activated, and the renderer's own anchor then: a newer one of the renderer's wins.
  const [activated, setActivated] = useState<{anchor: GraphAnchor; over: GraphAnchor | undefined}>()
  const anchor = activated && activated.over === props.anchor ? activated.anchor : props.anchor
  return useMemo(() => {
    // A group's card or link is drawn as one in any view, as it fades out of one that no longer has it (`isNeighbourGroup`);
    // only a group the scope has now opens.
    const groupOf = (id: string) => {
      const card = id.replace(/:link$/u, '')
      return groups?.has(card) ? card : undefined
    }
    const {synthetic, syntheticAction, compact, onSelect} = props
    return {
      ...props,
      ...(anchor ? {anchor} : {}),
      synthetic: (id: string) => isNeighbourGroup(id) || (synthetic?.(id) ?? false),
      syntheticAction: (entity: Entity) => {
        if (!isNeighbourGroup(entity.id)) return syntheticAction?.(entity)
        const open = entity.data?.open === true
        return {label: open ? `Hide ${entity.label.replace(/^Unchanged: /u, '')}` : `Show ${entity.label}`, expanded: open}
      },
      compact: (id: string) => isNeighbourGroup(id) || (compact?.(id) ?? false),
      onSelect: (id: string | null) => {
        if (id === null || !isNeighbourGroup(id)) {
          onSelect(id)
          return
        }
        const group = groupOf(id)
        if (!scope || group === undefined) return
        const open = props.model.entities.some(row => row.id === group && (row.after ?? row.before)?.data?.open === true)
        setActivated({anchor: {from: group, to: group}, over: props.anchor})
        if (open) scope.collapse([group])
        else scope.expand([group])
      },
    }
  }, [props, scope, groups, anchor])
}
