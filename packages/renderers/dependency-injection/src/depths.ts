// The layered layout's depths: how deep the composition resolves each card, from its entry points.
import {compareIds} from '@githubnext/projections-renderer-kit'

/**
 * The edges of a graph with each cycle broken where the composition first reaches it: a depth-first walk from the
 * entry points (nodes nothing points at), then from what no entry point reaches, each in ID order, counts an edge back
 * into its own path the other way. A graph without cycles keeps every edge; one with them keeps every card below what
 * first resolves it, rather than leaving what the cycle reaches without a depth. The walk depends on the graph alone,
 * never on the order nodes and edges are listed.
 */
function acyclicEdges(nodes: readonly string[], outgoing: ReadonlyMap<string, ReadonlySet<string>>): Map<string, Set<string>> {
  const pointedAt = new Set([...outgoing.values()].flatMap(children => [...children]))
  const byId = nodes.toSorted(compareIds)
  const acyclic = new Map(nodes.map(id => [id, new Set<string>()]))
  const walked = new Map<string, 'open' | 'done'>()
  for (const start of [...byId.filter(id => !pointedAt.has(id)), ...byId]) {
    if (walked.has(start)) continue
    walked.set(start, 'open')
    const path = [{id: start, children: [...(outgoing.get(start) ?? [])].toSorted(compareIds), next: 0}]
    while (path.length) {
      const top = path.at(-1)
      if (!top) break
      const child = top.children[top.next++]
      if (child === undefined) {
        walked.set(top.id, 'done')
        path.pop()
      } else if (walked.get(child) === 'open') acyclic.get(child)?.add(top.id)
      else {
        acyclic.get(top.id)?.add(child)
        if (!walked.has(child)) {
          walked.set(child, 'open')
          path.push({id: child, children: [...(outgoing.get(child) ?? [])].toSorted(compareIds), next: 0})
        }
      }
    }
  }
  return acyclic
}

/** Longest-path layer of every node from the roots, each cycle broken where the composition reaches it (`acyclicEdges`). */
export function layerDepths(nodes: string[], edges: {from: string; to: string}[]): Map<string, number> {
  const incoming = new Map(nodes.map(id => [id, 0]))
  const direct = new Map(nodes.map(id => [id, new Set<string>()]))
  for (const edge of edges) {
    if (edge.from !== edge.to && incoming.has(edge.to)) direct.get(edge.from)?.add(edge.to)
  }
  const outgoing = acyclicEdges(nodes, direct)
  for (const children of outgoing.values()) for (const child of children) incoming.set(child, (incoming.get(child) ?? 0) + 1)
  const depth = new Map<string, number>()
  const queue = nodes.filter(id => incoming.get(id) === 0)
  for (const id of queue) depth.set(id, 0)
  // The queue grows as it is read: an array's iterator reaches the items pushed during the loop.
  for (const id of queue) {
    for (const child of outgoing.get(id) ?? []) {
      depth.set(child, Math.max(depth.get(child) ?? 0, (depth.get(id) ?? 0) + 1))
      incoming.set(child, (incoming.get(child) ?? 0) - 1)
      if (incoming.get(child) === 0) queue.push(child)
    }
  }
  for (const id of nodes) if (!depth.has(id)) depth.set(id, 0)
  return depth
}
