// One layout of a graph: ELK places its cards, then the cards with no relationships and the routes are added.
import type {ElkNode} from 'elkjs/lib/elk-api.js'
import type {Point} from '../edge-arrows.js'
import type {LayoutEdge, GraphLayout, GraphLayoutOptions, LayoutNode} from './model.js'
import {edgeNodeSpacing, median, rootPadding} from './placement.js'
import {routeEdges, type Redone} from './routing.js'
import {elkInput} from './elk-input.js'
import {elkRun} from './elk-run.js'
import {placeCards, type Plan} from './elk-placement.js'
import {placeUnlinked, type Box} from './unlinked.js'
import {arrangeBlocks, placeBlocks, routeBlocks} from './block-layout.js'
import {alignWraps, columnGrid, gridCourses, placedWraps, snapToGrid} from './grid.js'
import type {LayoutWrap} from './wraps.js'
import {routeCycles} from './cycle-routes.js'
import {loopRooms} from './self-loops.js'
import {keepBackRoutes, layoutBoundaries} from './routing/boundaries.js'

/**
 * Lays the graph out with layer gap `gap`, in `given`'s order and alignment when given. With `redone`, it gives up on
 * routing, returning no layout, once its crowding says the try is laid out again (see `Redone`).
 */
export async function layOut(
  nodes: readonly LayoutNode[],
  edges: readonly LayoutEdge[],
  options: GraphLayoutOptions,
  gap: number,
  given?: Plan,
  redone?: Redone,
): Promise<{layout: GraphLayout | undefined; crowding: number; plan: Plan; alignment: GraphLayout['alignment']}> {
  const input = elkInput(nodes, edges, options)
  const {
    direction,
    across,
    groups,
    hints,
    placed,
    stages,
    viaJunction,
    ordered,
    unlinked,
    elkId,
    elkEdges,
    parts,
    blocks,
    blockOf,
    routedAs,
  } = input
  // Without a reference layout, ELK first orders the cards to cross least, then places them in that order. Graphs with
  // boundaries keep ELK's own placement, which the boundaries' padding and nesting shape.
  const laidHints = new Map([...hints].filter(([id]) => elkId.has(id)))
  const {result, plan, alignment} = await placeCards(input, elkRun(input, gap), options, laidHints, gap, given)

  const boxes = new Map<string, Box>()
  const visit = (node: ElkNode) => {
    for (const child of node.children ?? []) {
      boxes.set(child.id, {x: child.x ?? NaN, y: child.y ?? NaN, width: child.width ?? NaN, height: child.height ?? NaN})
      visit(child)
    }
  }
  visit(result)
  for (const [id, elk] of elkId) {
    const box = boxes.get(elk)
    if (!box || ![box.x, box.y, box.width, box.height].every(Number.isFinite)) {
      throw new Error(`Graph layout did not produce finite geometry for "${id}".`)
    }
  }
  const polylines = new Map<string, Point[]>()
  for (const edge of result.edges ?? []) {
    const chain = (edge.sections ?? []).flatMap(section => [section.startPoint, ...(section.bendPoints ?? []), section.endPoint])
    if (chain.length && chain.every(point => Number.isFinite(point.x) && Number.isFinite(point.y))) polylines.set(edge.id, chain)
  }

  let width = result.width ?? 0,
    height = result.height ?? 0
  // Cards snap to a grid of columns (see `snapToGrid`), whose courses around the cards replace ELK's.
  // Left to right, rows a card's breadth and ELK's spacing apart leave no room for a self-loop: ELK's placement keeps it.
  const grid = direction === 'RIGHT' && input.loops.length ? undefined : columnGrid(input, boxes, options.columnPitch)
  let trunks: Map<string, Point[]> | undefined
  if (grid) {
    const snapped = snapToGrid(input, boxes, grid, gap, plan.wraps)
    const courses = snapped.courses
    trunks = snapped.reaches
    polylines.clear()
    for (const [id, course] of courses) polylines.set(id, course)
    const reach = Math.max(...[...boxes.values()].map(box => (direction === 'DOWN' ? box.x + box.width : box.y + box.height))) + rootPadding
    if (direction === 'DOWN') width = reach
    else height = reach
  }
  // A block's cards as they go: on the grid's columns, a pitch apart, where they took ELK's.
  const arrangements = arrangeBlocks(input, boxes, grid)
  // A step of a transition stays where the reference layout had it: ELK starts every layout at its padding, so one
  // narrower than the reference moves across as a whole to where its cards were. Cards with no relationships (see
  // below) then take their places in the room it leaves.
  if (laidHints.size && !groups.size) {
    let shift = Math.max(
      0,
      median(
        [...laidHints].map(
          ([id, point]) =>
            point[across] - boxes.get(elkId.get(id)!)![across] - boxes.get(elkId.get(id)!)![direction === 'DOWN' ? 'width' : 'height'] / 2,
        ),
      ),
    )
    // On a grid, by whole columns, so the step's cards stay on the reference layout's column lines.
    if (grid) shift = Math.round(shift / grid.pitch) * grid.pitch
    for (const box of boxes.values()) box[across] += shift
    for (const chain of [...polylines.values(), ...(trunks?.values() ?? [])]) for (const point of chain) point[across] += shift
    if (direction === 'DOWN') width += shift
    else height += shift
  }
  // Wrapped layers keep the reference layout's cells and columns, and routes' courses go round them there.
  if (grid && alignWraps(input, boxes, grid, plan.wraps)) {
    const settled = gridCourses(input, boxes, grid, gap)
    trunks = settled.reaches
    polylines.clear()
    for (const [id, course] of settled.courses) polylines.set(id, course)
    width = Math.max(width, ...[...boxes.values()].map(box => box.x + box.width + rootPadding))
  }
  const wraps = grid ? placedWraps(input, boxes, grid, plan.wraps) : new Map<string, LayoutWrap>()
  const placedUnlinked = unlinked.size ? placeUnlinked(input, boxes, trunks ?? polylines, {width, height}, grid) : undefined
  // Cards laid out broader for their self-loops (see `loopRooms`) take their own breadth back, now that every card,
  // those with no relationships too, is placed clear of the room.
  for (const [id, room] of loopRooms(input)) {
    const box = boxes.get(elkId.get(id) ?? '')
    if (!box) continue
    if (direction === 'DOWN') box.width -= room
    else box.height -= room
  }
  if (placedUnlinked) ({width, height} = placedUnlinked)
  const {inBlocks, laidBlocks} = placeBlocks(input, boxes, arrangements)
  const points = new Map<string, Point>(),
    sizes = new Map<string, {width: number; height: number}>()
  for (const node of ordered) {
    const box = inBlocks.get(node.id) ?? placedUnlinked?.placed.get(node.id) ?? boxes.get(elkId.get(node.id)!)!
    points.set(node.id, {x: box.x + box.width / 2, y: box.y + box.height / 2})
    sizes.set(node.id, {width: box.width, height: box.height})
  }
  const nodeOf = new Map<string, string>([...elkId].map(([id, elk]) => [elk, id]))
  const boundaries = layoutBoundaries(groups, points, sizes, nodes)
  const routed = routeEdges(
    {
      edges: placed,
      parts: new Map(placed.map(edge => [edge.id, parts.get(edge.id)!])),
      ends: new Map(
        elkEdges.map(edge => [
          edge.id,
          {from: nodeOf.get(edge.sources[0]!) ?? edge.sources[0]!, to: nodeOf.get(edge.targets[0]!) ?? edge.targets[0]!},
        ]),
      ),
      polylines,
      boxes: new Map([
        ...[...points].map(([id, point]) => [id, {...point, ...sizes.get(id)!}] as const),
        ...[...laidBlocks].map(([id, block]) => [id, block] as const),
        ...stages.map((_, index) => {
          const box = boxes.get(`j${index}`)!
          return [`j${index}`, {x: box.x + box.width / 2, y: box.y + box.height / 2, width: 0, height: 0}] as const
        }),
      ]),
      // A block is one card to its routes; its own cards are inside it, clear of them.
      cards: new Set([...[...points.keys()].filter(id => !groups.has(id) && !blockOf.has(id)), ...blocks.keys()]),
      blocks: new Set(blocks.keys()),
      boundaries,
      loose: unlinked,
      direction,
      gap,
      grid: Boolean(grid),
    },
    redone,
  )
  // Routing stopped once the gap was known to be too narrow: there is no layout, only how much wider it must be.
  if (!('routes' in routed)) return {layout: undefined, crowding: routed.crowding, plan, alignment}
  const {routes, ports, crowding} = routed
  routeBlocks(input, points, routes, ports)
  // Back edges and self-loops go round what the rest leaves, and the drawing grows to hold them.
  const cycles = routeCycles({
    direction,
    back: input.back,
    loops: input.loops,
    boxes: new Map([
      ...[...points].flatMap(([id, point]) => {
        const size = sizes.get(id)
        return size ? [[id, {...point, ...size}] as const] : []
      }),
      ...[...laidBlocks].map(([id, block]) => [id, block] as const),
    ]),
    groups: new Set(groups.keys()),
    placed,
    routes,
    ports,
  })
  // Back edges go round the layers beside the cards; where that runs along a boundary, they go round it on the grid.
  keepBackRoutes(routes, input.back, boundaries, {points, sizes, groups, blockOf, laidBlocks})
  const cycleMargin = rootPadding - edgeNodeSpacing
  if (direction === 'DOWN') {
    width = Math.max(width, cycles.across + cycleMargin)
    height = Math.max(height, cycles.along + cycleMargin)
  } else {
    width = Math.max(width, cycles.along + cycleMargin)
    height = Math.max(height, cycles.across + cycleMargin)
  }
  const junctions = stages.map((_, index) => {
    const box = boxes.get(`j${index}`)!
    return {x: box.x + box.width / 2, y: box.y + box.height / 2}
  })
  return {
    layout: {
      points,
      sizes,
      routes,
      groups,
      blocks: laidBlocks,
      // Wrapped only on a grid, where its cells are columns.
      wraps,
      ...(grid ? {columnPitch: grid.pitch} : {}),
      junctions,
      shared: new Set([
        ...[...viaJunction.keys()].filter(id => routes.has(id)),
        ...[...routedAs].filter(([, as]) => viaJunction.has(as)).map(([id]) => id),
      ]),
      ports,
      layerGap: gap,
      alignment,
      width,
      height,
    },
    crowding,
    plan,
    alignment,
  }
}
