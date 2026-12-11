// A large container's layout by module (see `foldModules`): each open module laid out on its own, in a frame, and each
// folded module's card and unit in no module alone, unframed; the blocks placed in tiers, so arrows between them point
// down (`blockTiers`).
import {compareIds} from '@githubnext/projections-renderer-kit'
import {moduleFrameMetrics, moduleShelfAspect} from './constants.js'
import {diMetrics} from './geometry.js'
import {layoutDiModel, type DiPosition} from './layout.js'
import type {DiModel} from './model.js'
import {blockTiers} from './module-tiers.js'
import type {DiArrow} from './wrap-gaps.js'

/** One block of the layout: its units laid out on their own (`layoutDiModel`). */
interface Block {
  positions: Map<string, DiPosition>
  /** Its cards' extent around its own origin, card centres to card edges. */
  left: number
  right: number
  bottom: number
  /** How many rows it has. */
  rows: number
}

function block(model: DiModel, ids: readonly string[], height: number, arrows: readonly DiArrow[]): Block {
  const members = new Set(ids)
  const inside = (item: {from: string; to: string}) => members.has(item.from) && members.has(item.to)
  const positions = layoutDiModel(
    {units: model.units.filter(unit => members.has(unit.id)), links: model.links.filter(inside)},
    height,
    arrows.filter(inside),
  )
  const placed = [...positions.values()]
  return {
    positions,
    left: Math.min(...placed.map(position => position.x)) - diMetrics.width / 2,
    right: Math.max(...placed.map(position => position.x)) + diMetrics.width / 2,
    bottom: Math.max(...placed.map(position => position.y)) + height,
    rows: Math.max(...placed.map(position => position.depth)) + 1,
  }
}

/** A block placed: the left edge of its frame's outer box. */
interface Placed<Item> {
  item: Item
  x: number
}

/**
 * The layout of a container grouped by module: each of `groups`' modules laid out on its own (`layoutDiModel`, with
 * the arrows inside it), framed, and every other unit of `model` (a folded module's card, a unit in no module) a block
 * of its own. The blocks are placed in tiers (`blockTiers`), so every arrow between two blocks points down, from the
 * units that construct to the units constructed, as the layered composition's do: none points up, and none runs
 * sideways between blocks side by side. Each tier's blocks are ordered by where the arrows into them come from (the
 * mean centre of the blocks above they come from), then the module with the most units first, then by name, and
 * placed left to right, a tier wider than about `moduleShelfAspect` times the composition's height wrapping into
 * shelves, each shelf centred. Each block's cards are set in by its frame's padding and below its label's band
 * (`moduleFrameMetrics`), so a frame drawn around them never overlaps another's. A shelf's rows take the next depths,
 * so each card's `depth` is its row from the top of the whole composition, as the cards' heights and the arrows'
 * routes read it.
 */
export function layoutDiGroups(
  model: DiModel,
  groups: ReadonlyMap<string, readonly string[]>,
  height: number,
  arrows: readonly DiArrow[],
): Map<string, DiPosition> {
  const grouped = new Set([...groups.values()].flat())
  const members = [
    ...[...groups]
      .filter(([, ids]) => ids.length)
      .toSorted(([a, left], [b, right]) => right.length - left.length || compareIds(a, b))
      .map(([, ids]) => [...ids]),
    ...model.units
      .map(unit => unit.id)
      .filter(id => !grouped.has(id))
      .toSorted(compareIds)
      .map(id => [id]),
  ]
  const blocks = members.map((ids, index) => ({...block(model, ids, height, arrows), index}))
  const blockOf = new Map(members.flatMap((ids, index) => ids.map(id => [id, index] as const)))
  const edges = arrows.flatMap(arrow => {
    const [from, to] = [blockOf.get(arrow.from), blockOf.get(arrow.to)]
    return from === undefined || to === undefined || from === to ? [] : [[from, to] as const]
  })
  const tiers = blockTiers(blocks.length, edges)
  const {pad, header, gap} = moduleFrameMetrics
  const outerWidth = (item: Block) => item.right - item.left + 2 * pad
  const outerHeight = (item: Block) => item.bottom + header + pad
  const area = blocks.reduce((sum, item) => sum + (outerWidth(item) + gap) * (outerHeight(item) + gap), 0)
  const across = Math.max(...blocks.map(outerWidth), Math.sqrt(area * moduleShelfAspect))
  const from = new Map<number, number[]>()
  for (const [source, to] of edges) from.set(to, [...(from.get(to) ?? []), source])
  const centres = new Map<number, number>()
  const positions = new Map<string, DiPosition>()
  let [top, depth] = [0, 0]
  for (let tier = 0; tier <= Math.max(-1, ...tiers); tier++) {
    const inTier = blocks.filter(({index}) => tiers[index] === tier)
    const pull = ({index}: {index: number}) => {
      const above = (from.get(index) ?? []).flatMap(source => centres.get(source) ?? [])
      return above.length ? above.reduce((sum, x) => sum + x, 0) / above.length : Number.POSITIVE_INFINITY
    }
    const byPull = (a: {index: number}, b: {index: number}) => (pull(a) === pull(b) ? a.index - b.index : pull(a) - pull(b))
    for (const shelf of shelves(inTier.toSorted(byPull), outerWidth, across)) {
      for (const {item, x} of shelf) {
        centres.set(item.index, x + outerWidth(item) / 2)
        for (const [id, position] of item.positions) {
          positions.set(id, {
            ...position,
            x: x + pad - item.left + position.x,
            y: top + header + position.y,
            depth: depth + position.depth,
          })
        }
      }
      top += Math.max(...shelf.map(({item}) => outerHeight(item))) + gap
      depth += Math.max(...shelf.map(({item}) => item.rows))
    }
  }
  return positions
}

/**
 * `ordered` blocks placed left to right, `gap` apart, in shelves at most `across` wide (a block wider than that alone
 * on one), each shelf centred on the composition's middle.
 */
function shelves<Item>(ordered: readonly Item[], width: (item: Item) => number, across: number): Placed<Item>[][] {
  const {gap} = moduleFrameMetrics
  const rows: Item[][] = []
  let used = 0
  for (const item of ordered) {
    const row = rows.at(-1)
    if (row && used + gap + width(item) <= across) {
      row.push(item)
      used += gap + width(item)
    } else {
      rows.push([item])
      used = width(item)
    }
  }
  return rows.map(row => {
    const total = row.reduce((sum, item) => sum + width(item), 0) + gap * (row.length - 1)
    let x = (across - total) / 2
    return row.map(item => {
      const placed = {item, x}
      x += width(item) + gap
      return placed
    })
  })
}
