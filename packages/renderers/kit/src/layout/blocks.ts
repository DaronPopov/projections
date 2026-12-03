// Sibling blocks: many cards with the same relationships, wrapped into one grid that ELK lays out as a single node.
import type {Point} from '../edge-arrows.js'
import {cardHeight, cardWidth, compareIds, type LayoutEdge, type LayoutNode} from './model.js'

/** The fewest siblings wrapped into a block: fewer stand in their layer's row, as wide as a few cards. */
export const blockMinimum = 6
/** Space between the cards in a block, and between them and its edge. */
export const blockGap = 16
/** A block's padding round its cards: room for its caption above them. */
export const blockPadding = {top: 40, side: 16, bottom: 16}
/** How much wider than deep (across the layers, then along them) a block's grid aims to be. */
const blockAspect = 3

/** A laid-out block: its centre and size, like a card's, and its cards in reading order. */
export interface LayoutBlock extends Point {
  /** The tray's width, its padding and any overhang into the columns' gaps included. */
  width: number
  /** The tray's height, its caption and padding included. */
  height: number
  /** Its cards' IDs, in reading order. */
  members: readonly string[]
}

/**
 * The relationships a card has, as one key: each source and target with the relationship's kind and how it is drawn
 * (`LayoutEdge.bundle`), so a block's routes, drawn as one, never hide a route drawn differently.
 */
function signatures(cards: ReadonlySet<string>, edges: readonly LayoutEdge[]): Map<string, string> {
  const ends = new Map<string, string[]>()
  const add = (id: string, end: string) => {
    if (!cards.has(id)) return
    const list = ends.get(id) ?? []
    list.push(end)
    ends.set(id, list)
  }
  for (const edge of edges) {
    const how = `${edge.kind}\u0000${edge.bundle ?? ''}`
    add(edge.from, `>${edge.to}\u0000${how}`)
    add(edge.to, `<${edge.from}\u0000${how}`)
  }
  return new Map([...ends].map(([id, list]) => [id, JSON.stringify(list.toSorted(compareIds))]))
}

/** The IDs `keys` has, by their key. */
function groupBy(ids: Iterable<string>, keys: ReadonlyMap<string, string>): Map<string, string[]> {
  const result = new Map<string, string[]>()
  for (const id of ids) {
    const key = keys.get(id)
    if (key === undefined) continue
    const list = result.get(key) ?? []
    list.push(id)
    result.set(key, list)
  }
  return result
}

/** A short, stable ID for a block, from the relationships its cards share. */
function blockId(signature: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < signature.length; index++) hash = Math.imul(hash ^ signature.charCodeAt(index), 0x01000193)
  return `pk-block:${(hash >>> 0).toString(36)}`
}

/**
 * Sibling blocks among `cards`: `blockMinimum` or more that share every relationship (the same sources and targets,
 * kinds and bundles), by block ID, each in `order`. With `given` (a reference layout's
 * blocks), only cards one block held are blocked together, under its ID and in its order, two or more of them, so a
 * transition's steps keep their union's blocks rather than wrapping a different set.
 */
export function siblingBlocks(
  cards: ReadonlySet<string>,
  edges: readonly LayoutEdge[],
  order: (a: string, b: string) => number,
  given?: ReadonlyMap<string, readonly string[]>,
): Map<string, string[]> {
  const keys = signatures(cards, edges)
  const blocks = new Map<string, string[]>()
  if (given) {
    for (const [id, members] of given) {
      const bySignature = groupBy(members, keys)
      const largest = [...bySignature.values()].toSorted((a, b) => b.length - a.length)[0]
      if (largest && largest.length >= 2) blocks.set(id, largest)
    }
    return blocks
  }
  const bySignature = groupBy(cards, keys)
  for (const [signature, members] of bySignature) {
    if (members.length >= blockMinimum) blocks.set(blockId(signature), members.toSorted(order))
  }
  return blocks
}

/**
 * How a block of `count` cards wraps: `across` cards in each line (along the layer), `along` lines of them. Lines are
 * about `blockAspect` times as long across the layers as the block is deep, and as full as they can be.
 */
export function blockGrid(count: number, breadth: number, depth: number): {across: number; along: number} {
  const wanted = Math.min(count, Math.max(1, Math.ceil(Math.sqrt((blockAspect * count * depth) / breadth))))
  const along = Math.ceil(count / wanted)
  return {across: Math.ceil(count / along), along}
}

/** A card's size, as laid out. */
const sizeOf = (node: LayoutNode) => ({width: node.width ?? cardWidth, height: node.height ?? cardHeight(node.kind)})

/** A block's cards relative to its footprint's top-left corner, and the footprint's size. */
export interface BlockArrangement {
  offsets: Map<string, {x: number; y: number; width: number; height: number}>
  width: number
  height: number
  /** How far the tray reaches past the footprint on either side across the layers (into the columns' gaps on a grid). */
  overhang: number
}

/**
 * Where a block's cards go, in reading order (line by line, each line from its start), and the block's footprint. Each
 * line is as deep as its deepest card. With `pitch` (a grid's, see `columnGrid`), cards start a pitch apart across the
 * layers, on the grid's columns, and the footprint is as broad as the columns they take: the tray's sides reach past it
 * into the gaps between columns. Otherwise they start `blockGap` apart inside the tray's padding.
 */
export function blockArrangement(members: readonly LayoutNode[], direction: 'DOWN' | 'RIGHT', pitch?: number): BlockArrangement {
  const cards = members.map(node => ({id: node.id, size: sizeOf(node)}))
  const breadthOf = (size: {width: number; height: number}) => (direction === 'DOWN' ? size.width : size.height)
  const depthOf = (size: {width: number; height: number}) => (direction === 'DOWN' ? size.height : size.width)
  const breadth = Math.max(...cards.map(card => breadthOf(card.size)))
  const {across} = blockGrid(members.length, breadth, Math.max(...cards.map(card => depthOf(card.size))))
  // The block's lines, each its cards in order.
  const lines = Array.from({length: Math.ceil(cards.length / across)}, (_, line) => cards.slice(line * across, (line + 1) * across))
  const [before, after] = direction === 'DOWN' ? [blockPadding.top, blockPadding.bottom] : [blockPadding.side, blockPadding.side]
  // Across the layers: the caption's side first (the left top to bottom, the top left to right).
  const [start, end] = direction === 'DOWN' ? [blockPadding.side, blockPadding.side] : [blockPadding.top, blockPadding.bottom]
  const step = pitch ?? breadth + blockGap
  const inset = pitch === undefined ? start : 0
  const offsets = new Map<string, {x: number; y: number; width: number; height: number}>()
  let alongAt = before
  for (const line of lines) {
    for (const [column, {id, size}] of line.entries()) {
      const acrossAt = inset + column * step
      offsets.set(id, direction === 'DOWN' ? {x: acrossAt, y: alongAt, ...size} : {x: alongAt, y: acrossAt, ...size})
    }
    alongAt += Math.max(...line.map(card => depthOf(card.size))) + blockGap
  }
  const alongExtent = alongAt - blockGap + after
  const acrossExtent = inset + (across - 1) * step + breadth + (pitch === undefined ? end : 0)
  return {
    offsets,
    ...(direction === 'DOWN' ? {width: acrossExtent, height: alongExtent} : {width: alongExtent, height: acrossExtent}),
    overhang: pitch === undefined ? 0 : blockPadding.side,
  }
}
