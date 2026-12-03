// Sibling blocks placed where ELK put them: their cards in lines, their trays, and their cards' routes.
import type {Point} from '../edge-arrows.js'
import type {Spline} from '../splines.js'
import {blockArrangement, type BlockArrangement, type LayoutBlock} from './blocks.js'
import type {ElkInput} from './elk-input.js'
import type {Grid} from './grid.js'
import type {RoutePorts} from './model.js'
import type {Box} from './unlinked.js'

/**
 * Each block's arrangement as it is drawn: on the grid's columns, a pitch apart, where ELK laid it out a pitch of its
 * own apart (see `blockArrangement`). Resizes each block's box in `boxes` (ELK's, by ELK ID) to its arrangement's size,
 * so the cards and routes placed after it see the block as drawn.
 */
export function arrangeBlocks(input: ElkInput, boxes: Map<string, Box>, grid: Grid | undefined): Map<string, BlockArrangement> {
  const arrangements = new Map<string, BlockArrangement>()
  for (const [id, block] of input.blocks) {
    const arranged = grid && block.gridded ? blockArrangement(block.nodes, input.direction, grid.pitch) : block.arranged
    const box = boxes.get(input.elkId.get(id) ?? '')
    if (!box) throw new Error(`Graph layout did not place block "${id}".`)
    box.width = arranged.width
    box.height = arranged.height
    arrangements.set(id, arranged)
  }
  return arrangements
}

/** Each block's cards in its lines, where ELK placed the block, and each block's tray: its footprint and overhang. */
export function placeBlocks(
  input: ElkInput,
  boxes: ReadonlyMap<string, Box>,
  arrangements: ReadonlyMap<string, BlockArrangement>,
): {inBlocks: Map<string, Box>; laidBlocks: Map<string, LayoutBlock>} {
  const inBlocks = new Map<string, Box>()
  const laidBlocks = new Map<string, LayoutBlock>()
  for (const [id, {members}] of input.blocks) {
    const block = boxes.get(input.elkId.get(id) ?? '')
    const arranged = arrangements.get(id)
    if (!block || !arranged) throw new Error(`Graph layout did not place block "${id}".`)
    for (const [card, offset] of arranged.offsets) inBlocks.set(card, {...offset, x: block.x + offset.x, y: block.y + offset.y})
    const {overhang} = arranged
    const [width, height] =
      input.direction === 'DOWN' ? [block.width + 2 * overhang, block.height] : [block.width, block.height + 2 * overhang]
    laidBlocks.set(id, {x: block.x + block.width / 2, y: block.y + block.height / 2, width, height, members})
  }
  return {inBlocks, laidBlocks}
}

/**
 * Each relationship of a block's card takes the route placed for the whole block (`ElkInput.routedAs`), with its ports
 * relative to its own cards; the block's own routes are taken out.
 */
export function routeBlocks(
  input: ElkInput,
  points: ReadonlyMap<string, Point>,
  routes: Map<string, Spline>,
  ports: Map<string, RoutePorts>,
): void {
  for (const [id, as] of input.routedAs) {
    const edge = input.blocked.get(id),
      route = routes.get(as),
      port = ports.get(as)
    const source = edge && points.get(edge.from),
      target = edge && points.get(edge.to)
    const [start, end] = [route?.[0], route?.at(-1)]
    if (!route || !port || !source || !target || !start || !end) throw new Error(`Graph layout did not produce a route for "${id}".`)
    routes.set(id, route)
    ports.set(id, {...port, from: {x: start.x - source.x, y: start.y - source.y}, to: {x: end.x - target.x, y: end.y - target.y}})
  }
  for (const as of new Set(input.routedAs.values())) {
    routes.delete(as)
    ports.delete(as)
  }
}
