import {compareIds, wrapAcross, wrapRows} from '@githubnext/projections-renderer-kit'
import {diMetrics} from './geometry.js'
import {blockTiers} from './module-tiers.js'
import {isFoldId} from './modules.js'
import type {DiModel} from './model.js'
import {arrowCourses, rowGapGrowth, wrappedGap, type DiArrow} from './wrap-gaps.js'
import {gapWideningPasses} from './constants.js'

/**
 * Each node's layer: below every node with an edge into it, as near the top as that allows (its longest path from a node
 * nothing points into). Nodes in a cycle are ordered as `nodes` lists them, which breaks it, so only the edges back up
 * it point up (`blockTiers`); a fold (`isFoldId`) comes after the units in its cycle, as it stands for the rest of its
 * module, and goes below them.
 */
export function layerDepths(nodes: string[], edges: {from: string; to: string}[]): Map<string, number> {
  const ordered = [...nodes.filter(id => !isFoldId(id)), ...nodes.filter(isFoldId)]
  const index = new Map(ordered.map((id, position) => [id, position]))
  const tiers = blockTiers(
    ordered.length,
    edges.flatMap(edge => {
      const [from, to] = [index.get(edge.from), index.get(edge.to)]
      return from === undefined || to === undefined ? [] : [[from, to] as const]
    }),
  )
  return new Map(ordered.map((id, position) => [id, tiers[position] ?? 0]))
}

export interface DiPosition {
  x: number
  y: number
  /** The row the unit sits in, from the top: its layer's, or one of the rows a wide layer wraps into. */
  depth: number
  /** Whether its layer wraps into rows, which share the layer's columns (see `layoutDiModel`). */
  wrapped: boolean
}

/**
 * The most units a layer keeps in one row: twice the kit's `wrapAcross`, twelve cards, about 3,800 units wide, within the
 * widest image `--png` draws at full size. A row is where a layer's arrows route best, between its cards and the next
 * row's; a wider layer (a container's hundreds of registrations) wraps.
 */
const wrapLayer = 2 * wrapAcross

/**
 * Layered composition layout: roots are the entry points nothing injects, and
 * each unit sits below the units that construct it. Sibling order is settled by
 * barycenter passes so shared dependencies do not drag crossings through the
 * whole graph, and parents are then centered over what they compose. A layer of
 * more than `wrapLayer` units wraps into rows of about the kit's `wrapAcross`, in
 * its order (the kit's `wrapRows`), as a graph's wide layers do, so a container of
 * hundreds of registrations nothing links is a block of rows rather than a strip
 * thousands of cards wide. The rows share the layer's columns, from the left, so
 * arrows from its upper rows run straight down the gaps between them, and those
 * gaps widen to hold each arrow's lane (`wrappedGap`). Rows are `height` apart,
 * and a row gap, grown where arrows from a wrapped layer turn (`rowGapGrowth`).
 * The room is made for `arrows`, the arrows drawn, each with its change, which
 * decides the ports it leaves from as the router does: by default, the model's
 * links, drawn alike.
 */
export function layoutDiModel(
  model: DiModel,
  height: number = diMetrics.height,
  arrows: readonly DiArrow[] = model.links.map((link, index) => ({key: `${index}`, from: link.from, to: link.to, status: 'unchanged'})),
): Map<string, DiPosition> {
  const ids = model.units.map(unit => unit.id)
  const present = new Set(ids)
  const links = model.links.filter(link => present.has(link.from) && present.has(link.to))
  const depths = layerDepths(ids, links)
  const children = new Map(ids.map(id => [id, [] as string[]]))
  const parents = new Map(ids.map(id => [id, [] as string[]]))
  for (const link of links) {
    if (depths.get(link.to)! <= depths.get(link.from)!) continue
    children.get(link.from)!.push(link.to)
    parents.get(link.to)!.push(link.from)
  }

  const order = new Map<string, number>()
  const stack = ids
    .filter(id => (parents.get(id)?.length ?? 0) === 0)
    .toSorted(compareIds)
    .toReversed()
  const visited = new Set<string>()
  while (stack.length) {
    const id = stack.pop()!
    if (visited.has(id)) continue
    visited.add(id)
    order.set(id, order.size)
    for (const child of children.get(id)!.toSorted(compareIds).toReversed()) stack.push(child)
  }
  for (const id of ids.toSorted(compareIds)) if (!order.has(id)) order.set(id, order.size)

  const layers: string[][] = []
  for (const id of ids.toSorted((a, b) => order.get(a)! - order.get(b)!)) {
    const depth = depths.get(id) ?? 0
    ;(layers[depth] ??= []).push(id)
  }
  for (let layer = 0; layer < layers.length; layer++) layers[layer] ??= []

  const indexOf = () => {
    const index = new Map<string, number>()
    for (const layer of layers) {
      layer.forEach((id, position) => {
        index.set(id, position)
      })
    }
    return index
  }
  const barycenter = (id: string, related: Map<string, string[]>, index: Map<string, number>) => {
    const neighbors = related.get(id)!.filter(neighbor => index.has(neighbor))
    if (!neighbors.length) return Number.POSITIVE_INFINITY
    return neighbors.reduce((sum, neighbor) => sum + index.get(neighbor)!, 0) / neighbors.length
  }
  // Infinity minus Infinity is NaN, which a comparator must never return.
  const byBarycenter = (left: number, right: number) => (left === right ? 0 : left - right)
  for (let pass = 0; pass < 2; pass++) {
    const downward = indexOf()
    for (let depth = 1; depth < layers.length; depth++) {
      layers[depth]!.sort(
        (a, b) => byBarycenter(barycenter(a, parents, downward), barycenter(b, parents, downward)) || order.get(a)! - order.get(b)!,
      )
    }
    const upward = indexOf()
    for (let depth = layers.length - 2; depth >= 0; depth--) {
      layers[depth]!.sort(
        (a, b) => byBarycenter(barycenter(a, children, upward), barycenter(b, children, upward)) || order.get(a)! - order.get(b)!,
      )
    }
  }

  // Each layer's rows, and a wrapped layer's column gap: wide enough for the runs down each gap between its columns.
  const wraps = layers.map(layer =>
    layer.length > wrapLayer ? wrapRows(layer.map(() => 1)).map(cells => cells.flatMap(cell => layer[cell] ?? [])) : [layer],
  )
  const place = (gaps: readonly number[]) => {
    const positions = new Map<string, DiPosition>()
    let row = 0
    for (const [index, rows] of wraps.entries()) {
      const wrapped = rows.length > 1
      const step = diMetrics.width + (gaps[index] ?? diMetrics.columnGap)
      // A wrapped layer's rows share its columns, from the left, so the gaps between them run straight down the block.
      const across = Math.max(...rows.map(cells => cells.length))
      for (const cells of rows) {
        for (const [position, id] of cells.entries()) {
          const column = position - ((wrapped ? across : cells.length) - 1) / 2
          positions.set(id, {x: column * step, y: row * (height + diMetrics.rowGap), depth: row, wrapped})
        }
        row++
      }
    }
    const step = diMetrics.width + diMetrics.columnGap
    for (let depth = layers.length - 2; depth >= 0; depth--) {
      const layer = layers[depth]!
      // A wrapped layer keeps its grid: its rows can't each be centred over what they compose.
      if ((wraps[depth]?.length ?? 1) > 1) continue
      const desired = layer.map(id => {
        const below = children.get(id)!.filter(child => positions.has(child))
        return below.length ? below.reduce((sum, child) => sum + positions.get(child)!.x, 0) / below.length : positions.get(id)!.x
      })
      let previous = Number.NEGATIVE_INFINITY
      layer.forEach((id, position) => {
        const x = Math.max(desired[position]!, previous + step)
        positions.get(id)!.x = x
        previous = x
      })
      const shift = layer.length ? (positions.get(layer[0]!)!.x + positions.get(layer.at(-1)!)!.x) / 2 : 0
      for (const id of layer) positions.get(id)!.x -= shift
    }
    return positions
  }
  // A wrapped layer's column gap, as wide as the runs down its busiest gap need, placed again until the gaps hold, as
  // wider gaps move the cards and ports the arrows pass.
  const widen = (gaps: readonly number[], positions: ReadonlyMap<string, DiPosition>) => {
    const courses = arrowCourses(positions, arrows)
    return wraps.map((rows, index) =>
      rows.length > 1 ? Math.max(gaps[index] ?? diMetrics.columnGap, wrappedGap(rows.flat(), positions, courses)) : diMetrics.columnGap,
    )
  }
  let gaps = wraps.map(() => diMetrics.columnGap)
  let positions = place(gaps)
  if (!wraps.some(rows => rows.length > 1)) return positions
  const same = (a: readonly number[], b: readonly number[]) => a.every((gap, index) => gap === b[index])
  for (let pass = 0; pass < gapWideningPasses; pass++) {
    const wider = widen(gaps, positions)
    if (same(wider, gaps)) break
    gaps = wider
    positions = place(gaps)
  }
  // Each gap between rows tall enough for the runs of the arrows from a wrapped layer that turn in it.
  const extra = rowGapGrowth(positions, arrowCourses(positions, arrows))
  for (const position of positions.values()) position.y += extra.slice(0, position.depth).reduce((sum, grown) => sum + grown, 0)
  return positions
}
