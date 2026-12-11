// The graph ELK lays out: cards in a stable order, positional IDs, and relationships split at shared junctions.
import type {ElkExtendedEdge} from 'elkjs/lib/elk-api.js'
import type {Point} from '../edge-arrows.js'
import {cardWidth, compareIds, type LayoutEdge, type GraphLayoutOptions, type LayoutNode} from './model.js'
import {boundaryKinds, moduleGroups} from './groups.js'
import {sharedStages, type SharedStage} from './shared-stages.js'
import {blockArrangement, siblingBlocks, type BlockArrangement} from './blocks.js'
import {cardBreadth} from './grid.js'
import {nodeSpacing} from './placement.js'
import {breakCycles} from './cycles.js'
import {pixelTolerance} from '../constants.js'

/** A sibling block as ELK lays it out: one node, its cards' places in it relative to its top-left corner. */
export interface LaidBlock {
  members: string[]
  /** Its cards as ELK lays it out. */
  arranged: BlockArrangement
  /** Its cards' layout nodes, to arrange them again on the grid's columns (see `blockArrangement`). */
  nodes: LayoutNode[]
  /** Whether its cards go on the grid's columns, a pitch apart (see `columnGrid`). */
  gridded: boolean
}

export interface ElkInput {
  nodes: readonly LayoutNode[]
  direction: 'DOWN' | 'RIGHT'
  /** Which layer each card takes (see `GraphLayoutOptions.layering`). */
  layering: 'balanced' | 'depth'
  /** The coordinate across the layers. */
  across: 'x' | 'y'
  /** Compound boundaries and their children. */
  groups: Map<string, string[]>
  /** Each child's boundary. */
  member: Map<string, string>
  hints: ReadonlyMap<string, Point>
  /**
   * Relationships placed, in an order independent of their IDs, with a block's relationships drawn as one: one from
   * each source to the block, one from the block to each target (see `routedAs`).
   */
  placed: LayoutEdge[]
  /** Each relationship of a block's card, by ID: the ID of the one placed for the whole block. */
  routedAs: Map<string, string>
  /** The relationships of blocks' cards, by ID. */
  blocked: Map<string, LayoutEdge>
  /** Sibling blocks (see `siblingBlocks`), by block ID. */
  blocks: Map<string, LaidBlock>
  /** Each block's card: its block. */
  blockOf: Map<string, string>
  stages: SharedStage[]
  /** Relationships that would close a cycle, left out of ELK's graph and routed around it (see `breakCycles`). */
  back: LayoutEdge[]
  /** Relationships from a card to itself, left out of ELK's graph and drawn beside their cards. */
  loops: LayoutEdge[]
  /** Relationships through a junction, and its stage. */
  viaJunction: Map<string, number>
  /** Every node, in hinted order. */
  ordered: LayoutNode[]
  /** Cards with no relationships, placed in the room the rest leaves (see `placeUnlinked`). */
  unlinked: Set<string>
  /** Nodes ELK lays out: a block in place of its cards. */
  laid: LayoutNode[]
  elkId: Map<string, string>
  byElk: Map<string, string>
  elkEdges: ElkExtendedEdge[]
  /** ELK edges of each relationship: one, or two through a junction. */
  parts: Map<string, string[]>
}

export function elkInput(nodes: readonly LayoutNode[], edges: readonly LayoutEdge[], options: GraphLayoutOptions): ElkInput {
  const direction = options.orientation === 'horizontal' ? 'RIGHT' : 'DOWN'
  const kinds = boundaryKinds(options.compound)
  const groups = kinds.length ? moduleGroups(nodes, edges, kinds, options.boundaries) : new Map<string, string[]>()
  const given = options.hints ?? new Map<string, Point>()
  const across = direction === 'DOWN' ? 'x' : 'y'
  const byOrder = (a: string, b: string) => (given.get(a)?.[across] ?? Infinity) - (given.get(b)?.[across] ?? Infinity) || compareIds(a, b)
  const present = new Set(nodes.map(node => node.id))
  // ELK lays out a graph with no cycle: back edges and self-loops are routed around its layers once it has placed them.
  const {
    forward: relationships,
    back,
    loops,
  } = breakCycles(
    edges
      .filter(edge => present.has(edge.from) && present.has(edge.to) && !(edge.kind === 'contains' && groups.has(edge.from)))
      // Independent of edge IDs, which differ between a comparison and its mirror.
      .toSorted((a, b) => byOrder(a.from, b.from) || byOrder(a.to, b.to) || compareIds(a.kind, b.kind) || compareIds(a.id, b.id)),
    given,
    across === 'x' ? 'y' : 'x',
    byOrder,
  )
  // A card in a cycle stands on its own, never in a block: a block's cards share every relationship's route.
  const cyclic = new Set([...back, ...loops].flatMap(edge => [edge.from, edge.to]))

  // ELK IDs are positions, so geometry never depends on identifier text.
  const member = new Map<string, string>()
  for (const [group, children] of groups) for (const child of children) member.set(child, group)
  // Cards with no relationships take places on the rest's layers after ELK lays it out, or a grid of their own when
  // there is no rest (see `placeUnlinked`).
  // A card with a self-loop is laid out by ELK, which keeps room beside it for the loop (see `loopRooms`), and so is a
  // card whose relationships all run back in its union's order: they still link it to the rest.
  const linked = new Set([...relationships, ...back, ...loops].flatMap(edge => [edge.from, edge.to]))
  const free = new Set(
    nodes.filter(node => !groups.has(node.id) && !member.has(node.id) && linked.has(node.id) && !cyclic.has(node.id)).map(node => node.id),
  )
  const blockMembers = siblingBlocks(free, relationships, byOrder, options.blocks)
  const blockOf = new Map<string, string>()
  for (const [id, members] of blockMembers) for (const card of members) blockOf.set(card, id)
  const byId = new Map(nodes.map(node => [node.id, node]))
  const blocks = new Map<string, LaidBlock>()
  // Each block as ELK lays it out, by its first card.
  const blockNodes = new Map<string, LayoutNode>()
  const hints = new Map(given)
  // Top to bottom, cards snap to a grid of columns (see `columnGrid`): a block's cards take its columns, ELK's pitch
  // apart here, so the block spans whole columns and a card over its middle column stays over it.
  const median =
    direction === 'DOWN' && !groups.size
      ? cardBreadth(
          nodes.filter(node => !blockOf.has(node.id) && !groups.has(node.id)),
          direction,
        )
      : undefined
  for (const [id, members] of blockMembers) {
    const cards = members.flatMap(card => byId.get(card) ?? [])
    const gridded = median !== undefined && cards.every(card => (card.width ?? cardWidth) <= median + pixelTolerance)
    const arranged = blockArrangement(cards, direction, gridded ? median + nodeSpacing : undefined)
    blocks.set(id, {members, arranged, nodes: cards, gridded})
    // A block takes its first card's place in the order.
    blockNodes.set(members[0] ?? id, {id, kind: 'pk-block', width: arranged.width, height: arranged.height})
    // Where the reference layout had its cards: their middle.
    const points = members.map(card => given.get(card)).filter(point => point !== undefined)
    if (points.length) {
      hints.set(id, {
        x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
        y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
      })
    }
  }
  // A block's relationships, placed as one per source and target.
  const routedAs = new Map<string, string>()
  const blocked = new Map<string, LayoutEdge>()
  const placed: LayoutEdge[] = []
  const shared = new Map<string, string>()
  for (const edge of relationships) {
    const from = blockOf.get(edge.from) ?? edge.from,
      to = blockOf.get(edge.to) ?? edge.to
    if (from === edge.from && to === edge.to) {
      placed.push(edge)
      continue
    }
    const key = JSON.stringify([from, to, edge.kind, edge.bundle ?? ''])
    let id = shared.get(key)
    if (id === undefined) {
      id = `${blockOf.get(edge.from) ?? blockOf.get(edge.to)}:${shared.size}`
      shared.set(key, id)
      placed.push({...edge, id, from, to})
    }
    routedAs.set(edge.id, id)
    blocked.set(edge.id, edge)
  }
  // A junction is a node of its own, in a layer of its own: by depth, it would push its targets a stage further.
  const stages = options.junctions && options.layering !== 'depth' ? sharedStages(placed) : []
  const viaJunction = new Map(stages.flatMap((stage, index) => stage.edges.map(edge => [edge.id, index])))

  const ordered = nodes.toSorted((a, b) => byOrder(a.id, b.id))
  const unlinked = new Set(
    ordered.filter(node => !groups.has(node.id) && !member.has(node.id) && !linked.has(node.id)).map(node => node.id),
  )
  const laid = ordered.flatMap(node => {
    if (unlinked.has(node.id)) return []
    if (!blockOf.has(node.id)) return [node]
    const block = blockNodes.get(node.id)
    return block ? [block] : []
  })
  const elkId = new Map(laid.map((node, index) => [node.id, `n${index}`]))
  const elkEdges: ElkExtendedEdge[] = []
  const add = (source: string, target: string) => {
    const id = `e${elkEdges.length}`
    elkEdges.push({id, sources: [source], targets: [target]})
    return id
  }
  const parts = new Map<string, string[]>()
  for (const [index, stage] of stages.entries()) {
    for (const source of stage.sources) parts.set(`j${index}<${source}`, [add(elkId.get(source)!, `j${index}`)])
    for (const target of stage.targets) parts.set(`j${index}>${target}`, [add(`j${index}`, elkId.get(target)!)])
  }
  for (const edge of placed) {
    const stage = viaJunction.get(edge.id)
    parts.set(
      edge.id,
      stage === undefined
        ? [add(elkId.get(edge.from)!, elkId.get(edge.to)!)]
        : [...parts.get(`j${stage}<${edge.from}`)!, ...parts.get(`j${stage}>${edge.to}`)!],
    )
  }

  const byElk = new Map([...elkId].map(([id, elk]) => [elk, id]))
  return {
    nodes,
    direction,
    layering: options.layering ?? 'balanced',
    across,
    groups,
    member,
    hints,
    placed,
    routedAs,
    blocked,
    blocks,
    blockOf,
    back,
    loops,
    stages,
    viaJunction,
    ordered,
    unlinked,
    laid,
    elkId,
    byElk,
    elkEdges,
    parts,
  }
}
