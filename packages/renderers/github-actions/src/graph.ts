// The cards and arrows a side draws: the workflow's trigger and jobs, and its starts and needs, as a graph to lay out.
import {useMemo} from 'react'
import type {LayoutEdge} from '@githubnext/projections-renderer-kit'
import type {RendererProps} from '@githubnext/projections-renderer-kit/react'
import type {EntityChange} from '@githubnext/projections-renderer-sdk/presentation'
import {revision, type Side} from './model.js'
import {linkChange, type Link} from './arrows.js'
import {onSide} from '@githubnext/projections-renderer-kit/policy'

/** Whether a row is drawn on this side: the diff draws both revisions. */
const present = (row: EntityChange<unknown>, side: Side) => onSide(row, side)

/**
 * The cards and arrows a side draws, and the graph the layout places them by. A relationship names its endpoints by
 * their extraction IDs; the cards are presented rows (a declared rename is one row for both IDs), so each endpoint is
 * resolved through the model's `entityRow` of the revision the relationship is read from.
 */
export function useGraph(model: RendererProps['model'], side: Side, comparing: boolean) {
  return useMemo(() => {
    const nodes = model.entities.filter(row => present(row, side) && ['trigger', 'job'].includes(revision(row, side).kind))
    const ids = new Set(nodes.map(row => row.id))
    const links = model.relationships.flatMap((row): Link[] => {
      if (!present(row, side)) return []
      const ends = (which: 'before' | 'after') => {
        const relationship = row[which]
        if (relationship === undefined) return undefined
        const rows = model.entityRow[which]
        return {from: rows.get(relationship.from) ?? relationship.from, to: rows.get(relationship.to) ?? relationship.to}
      }
      const shown = (link: Link) => (ids.has(link.from) && ids.has(link.to) ? [link] : [])
      // The diff draws a need rewired between other jobs as its old link leaving and its new one arriving.
      const was = ends('before'),
        now = ends('after')
      if (side === 'diff' && was && now && (was.from !== now.from || was.to !== now.to)) {
        return [
          ...shown({row, key: `${row.id}:before`, part: 'before', ...was}),
          ...shown({row, key: `${row.id}:after`, part: 'after', ...now}),
        ]
      }
      const end = side === 'before' || now === undefined ? was : now
      return end ? shown({row, key: row.id, ...end}) : []
    })
    const edges = links.map((link): LayoutEdge => {
      // A changed need never shares a trunk with another, in the diff or a pane: it's drawn in its own hue.
      const change = comparing ? linkChange(link) : undefined
      const kind = revision(link.row, link.part ?? side).kind
      return {id: link.key, from: link.from, to: link.to, kind, ...(change !== undefined ? {bundle: change} : {})}
    })
    return {nodes, links, edges, comparing}
  }, [model, side, comparing])
}

export type Graph = ReturnType<typeof useGraph>
