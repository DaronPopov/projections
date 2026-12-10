// Ports on a card's in face for the routes into it.
import {portInset, spreadPorts} from '../../routes/ports.js'
import {hubPortSpacing} from '../../graph-canvas/fan-in.js'
import {entryInset} from '../../constants.js'
import {compareIds} from '../model.js'
import type {RoutingContext, Segment} from './context.js'
import {build} from './build.js'
import {enterable} from './boundaries.js'

/**
 * Ports for the routes into one card, in the given order (where they
 * approach from): spread evenly across its in face, dividing it into equal
 * parts (two routes enter at its thirds), never closer than `portInset` to
 * its corners (see `spreadPorts`), so converging routes keep their order,
 * their arrowheads stand well apart, and a lone route arrives in the middle.
 */
export function assign(ctx: RoutingContext, target: string, ordered: readonly Segment[]): void {
  const {across, at, box, breadth, inFace} = ctx
  // Top to bottom, routes enter a card only where no heading of a boundary round it stands over its top.
  const [low, high] =
    ctx.input.direction === 'DOWN' && ctx.boundaries.length
      ? enterable(
          ctx.cornerBox(target),
          ctx.boundaries,
          across(box(target)) - breadth(target) / 2,
          across(box(target)) + breadth(target) / 2,
          ordered.length,
        )
      : [across(box(target)) - breadth(target) / 2, across(box(target)) + breadth(target) / 2]
  const middle = (low + high) / 2,
    length = high - low
  const offsets = ctx.input.blocks?.has(target)
    ? blockPorts(
        ordered.map(segment => across(segment.start) - middle),
        length,
      )
    : spreadPorts(ordered.length, length, length / (ordered.length + 1), length < breadth(target) ? entryInset : portInset)
  for (const [index, segment] of ordered.entries()) {
    const end = at(inFace(target), middle + offsets[index]!)
    const moved = !segment.end || Math.hypot(segment.end.x - end.x, segment.end.y - end.y) > 1e-6
    segment.end = end
    // A route already built follows its port.
    if (moved && segment.route) build(ctx, segment)
  }
}

/** Routes into one card in the order they leave their sources, as `assign` first places their ports. */
export function byLeaving(ctx: RoutingContext, list: readonly Segment[]): Segment[] {
  const key = (segment: Segment) => ctx.across(segment.start)
  return list.toSorted((a, b) => key(a) - key(b) || compareIds(a.key, b.key))
}

/**
 * Ports on a block's in face (see `GraphLayout.blocks`), as offsets from its middle: each route enters across from where
 * it leaves its source, so it runs straight wherever its source is over the block, kept `portInset` from the face's ends
 * and `hubPortSpacing` apart in their order.
 */
function blockPorts(wanted: readonly number[], length: number): number[] {
  const reach = Math.max(0, length / 2 - portInset)
  const spread: number[] = []
  for (const offset of wanted) {
    spread.push(Math.max(Math.max(-reach, Math.min(reach, offset)), (spread.at(-1) ?? -Infinity) + hubPortSpacing))
  }
  // Pushed past the far end, they close up from it.
  const closed: number[] = []
  for (const offset of spread.toReversed()) closed.unshift(Math.min(offset, (closed[0] ?? reach + hubPortSpacing) - hubPortSpacing))
  return closed
}
