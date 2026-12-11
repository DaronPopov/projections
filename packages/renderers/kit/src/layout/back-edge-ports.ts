// Where back edges leave their sources: a port per bundle, shared with the source's relationships drawn alike.
import {portInset, portSpacing} from '../routes/ports.js'
import {compareIds, type LayoutEdge} from './model.js'
import type {Centred, CycleRouting, Frame} from './cycle-frame.js'
import {layoutEpsilon, portSlotStep} from '../constants.js'

/** Out ports already on each card's out face, by bundle, as offsets across from its middle. */
function outPorts(input: CycleRouting, frame: Frame): Map<string, Map<string, number>> {
  const ports = new Map<string, Map<string, number>>()
  for (const edge of input.placed) {
    const port = input.ports.get(edge.id)
    if (!port || !input.boxes.has(edge.from)) continue
    const list = ports.get(edge.from) ?? new Map<string, number>()
    if (!list.has(edge.bundle ?? '')) list.set(edge.bundle ?? '', frame.across(port.from))
    ports.set(edge.from, list)
  }
  return ports
}

/**
 * Up to `count` offsets from `limit` down to `-limit`, `spacing` apart and from every `taken` one, scanning from the
 * `from` end.
 */
function slots(taken: readonly number[], count: number, limit: number, spacing: number, from: 'high' | 'low'): number[] {
  const found: number[] = []
  for (let index = 0; index <= (4 * limit) / portSlotStep && found.length < count; index++) {
    const offset = from === 'high' ? limit - index * portSlotStep : -limit + index * portSlotStep
    if (Math.abs(offset) > limit + layoutEpsilon) break
    if ([...taken, ...found].every(other => Math.abs(other - offset) >= spacing - layoutEpsilon)) found.push(offset)
  }
  return found
}

/**
 * Ports for `count` new bundles on a face whose ports are at `taken` (offsets from its middle), at most `limit` from
 * the middle: past the taken ones toward the lanes, then before them, then between them, `portSpacing` apart or as near
 * as needs be; a face with no ports yet takes them centred on its middle. Every bundle drawn differently gets a port of
 * its own.
 */
export function freePorts(taken: readonly number[], count: number, limit: number): number[] {
  for (const spacing of [portSpacing, 12, 8, 6]) {
    if (!taken.length) {
      const centred = Array.from({length: count}, (_, index) => (index - (count - 1) / 2) * spacing)
      if (centred.every(offset => Math.abs(offset) <= limit + layoutEpsilon)) return centred
      continue
    }
    const free: number[] = []
    for (let offset = Math.max(...taken) + spacing; offset <= limit + layoutEpsilon; offset += spacing) free.push(offset)
    for (let offset = Math.min(...taken) - spacing; offset >= -limit - layoutEpsilon; offset -= spacing) free.push(offset)
    // Then the room between ports already there.
    for (const offset of slots(taken, count, limit, spacing, 'high')) if (!free.includes(offset)) free.push(offset)
    const apart = free.filter((offset, index) => free.slice(0, index).every(other => Math.abs(other - offset) >= spacing - layoutEpsilon))
    if (apart.length >= count) return apart.slice(0, count)
  }
  // More bundles than the face holds a few units apart: spread over it, apart from each other at least.
  return Array.from({length: count}, (_, index) => (count > 1 ? -limit + (2 * limit * index) / (count - 1) : 0))
}

/**
 * Where back edges leave each source, by bundle, as offsets from its out face's middle: a bundle its relationships
 * between the layers already leave from keeps their port, and the bundles only back edges draw get ports of their own,
 * allocated together (see `freePorts`), so none shares another's port and trunk.
 */
export function leavePorts(input: CycleRouting, frame: Frame): Map<string, Map<string, number>> {
  const ports = outPorts(input, frame)
  const needed = new Map<string, Set<string>>()
  for (const edge of input.back) {
    if (ports.get(edge.from)?.has(edge.bundle ?? '')) continue
    needed.set(edge.from, (needed.get(edge.from) ?? new Set<string>()).add(edge.bundle ?? ''))
  }
  for (const [id, bundles] of needed) {
    const box = input.boxes.get(id)
    if (!box) continue
    const list = ports.get(id) ?? new Map<string, number>()
    const offsets = freePorts([...list.values()], bundles.size, frame.breadth(box) / 2 - portInset)
    for (const [index, bundle] of [...bundles].toSorted(compareIds).entries()) list.set(bundle, offsets[index] ?? 0)
    ports.set(id, list)
  }
  return ports
}

/**
 * Where each back edge enters its target's out face, as an offset from its middle: from the lanes' end of the face,
 * inside its corner, a port apart from the other back edges into it and from the ports its own relationships leave from,
 * closer only when the face needs it. A face's back edges are placed together, in `ordered`'s order, so a route back keeps
 * its port while the target's other routes come and go as far as the face's room allows.
 */
export function enterPorts(
  ordered: readonly {edge: LayoutEdge; targetBox: Centred}[],
  leaving: ReadonlyMap<string, ReadonlyMap<string, number>>,
  frame: Frame,
): Map<LayoutEdge, number> {
  const byTarget = new Map<string, {edges: LayoutEdge[]; box: Centred}>()
  for (const {edge, targetBox} of ordered) {
    const entry = byTarget.get(edge.to) ?? {edges: [], box: targetBox}
    entry.edges.push(edge)
    byTarget.set(edge.to, entry)
  }
  const ports = new Map<LayoutEdge, number>()
  for (const [id, {edges, box}] of byTarget) {
    const limit = frame.breadth(box) / 2 - portInset
    const taken = [...(leaving.get(id)?.values() ?? [])]
    const spacings = [portSpacing, 12, 8, 6]
    const offsets =
      spacings.map(spacing => slots(taken, edges.length, limit, spacing, 'high')).find(found => found.length === edges.length) ??
      slots([], edges.length, limit, Math.max(1, (2 * limit) / Math.max(1, edges.length - 1)), 'high')
    for (const [index, edge] of edges.entries()) ports.set(edge, offsets[index] ?? 0)
  }
  return ports
}
