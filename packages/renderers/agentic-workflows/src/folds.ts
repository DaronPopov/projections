import {useCallback, useMemo, useState} from 'react'
import type {Folded} from '@githubnext/projections-renderer-kit'
import type {RendererProps} from '@githubnext/projections-renderer-kit/react'
import type {WorkflowItem} from './model.js'

/** A group's list under the Changes scope: a workflow it shows, or the fold standing for those it doesn't. */
export type WorkflowEntry = Folded<WorkflowItem>

/**
 * A group's workflows as the Changes scope draws them: the ones it shows first, then one fold for the rest, opened in
 * place. Unlike the kit's `foldList`, which keeps a run of one item because its fold would take as much room, a lone
 * unchanged workflow folds too: a card takes far more room than a fold, and the host counts it as hidden. Without a
 * scope every workflow is listed.
 */
export function useWorkflowFolds(workflows: readonly WorkflowItem[], scope: RendererProps['scope']) {
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set())
  const toggle = useCallback(
    (key: string) =>
      setOpened(previous => {
        const next = new Set(previous)
        if (!next.delete(key)) next.add(key)
        return next
      }),
    [],
  )
  const entries = useMemo((): WorkflowEntry[] => {
    const items = (list: readonly WorkflowItem[]) => list.map((item): WorkflowEntry => ({type: 'item', item}))
    if (!scope) return items(workflows)
    const shown = workflows.filter(item => scope.shown.has(item.row.id))
    const hidden = workflows.filter(item => !scope.shown.has(item.row.id))
    const first = hidden[0]
    if (!first) return items(shown)
    const open = opened.has(first.row.id)
    return [...items(shown), {type: 'fold', key: first.row.id, items: hidden, open}, ...(open ? items(hidden) : [])]
  }, [workflows, scope, opened])
  return {entries, toggle}
}
