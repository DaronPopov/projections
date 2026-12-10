// The connection rule of a subset canvas's Changes scope: a card it draws keeps a line whenever All draws one, through
// the card's unchanged neighbours, with the neighbours nothing else needs grouped into one card.
import {isContainment, isScopeChange} from '@githubnext/projections-renderer-sdk/presentation'
import type {ComparisonModel} from './model.js'
import {foldPrefix, holdsDrawn, partsOf, sides} from './scope-parts.js'
import type {ScopedParts} from './scope.js'

/**
 * The fewest of a card's unchanged neighbours, by direction and relationship kind, that `connectingContext` draws as one
 * group card (`NeighbourGroup`): a group of one takes as much room as its neighbour, and says less.
 */
export const neighbourGroupMinimum = 2

/** The ID prefix of a neighbour group's card: a fold (`isFold`), so `ScopeView.expand` opens it. */
export const neighbourGroupPrefix = `${foldPrefix}neighbours:`

/**
 * Whether `id` is a neighbour group's card (`NeighbourGroup.id`) or its link (the card's ID and `:link`), whatever the
 * scope: a canvas still draws a group card as one while it fades out of a view that no longer has it.
 */
export function isNeighbourGroup(id: string): boolean {
  return id.startsWith(neighbourGroupPrefix)
}

/**
 * Unchanged neighbours of one card, by direction and relationship kind, drawn as one card that counts them (`3 unchanged
 * packages`) and opens in place (`ScopeView.expand`): what the card links to (`out`) or what links to it (`in`) that no
 * other drawn card needs (`connectingContext`).
 */
export interface NeighbourGroup {
  /** Its card's row ID: `neighbourGroupPrefix` and the anchor, direction and kind as a JSON array. */
  id: string
  /** The card whose neighbours it groups. */
  anchor: string
  /** `out` for what the anchor links to, `in` for what links to it. */
  direction: 'out' | 'in'
  /** Their relationships' kind, which the group card's link takes. */
  kind: string
  /** The neighbours' entity row IDs, in the model's order. */
  members: readonly string[]
  /** The relationships between the anchor and them, by row ID. */
  links: readonly string[]
}

/** What the connection rule adds to a scope (`connectingContext`). */
export interface ConnectingContext {
  /** Rows drawn on their own, entities and relationships, none of which the scope shows. */
  ids: string[]
  /** Groups of neighbours drawn as one card each, by the group's ID; empty without `group`. */
  groups: Map<string, NeighbourGroup>
}

/** A line of a card: a relationship, not containment, from one of its rows to another card's. */
interface Line {
  row: string
  /** The row at this card's end (the card, or a part drawn in it). */
  end: string
  /** The row at the other end, and its card. */
  other: string
  otherCard: string
  direction: 'out' | 'in'
  kind: string
  changed: boolean
}

/**
 * Each entity row's card: itself, or where a canvas draws parts inside their card (`parts` `whole` or `fold`), its
 * outermost container. A line between two rows of one card is that card's own structure (a column and its table's
 * key), not a connection.
 */
function cardOf(model: ComparisonModel, parts: ScopedParts): (id: string) => string {
  if (parts === 'omit') return id => id
  const parent = new Map<string, string>()
  for (const [container, children] of partsOf(model)) for (const child of children) parent.set(child, container)
  return id => {
    const seen = new Set<string>()
    let card = id
    for (let up = parent.get(card); up !== undefined && !seen.has(up); up = parent.get(card)) {
      seen.add(card)
      card = up
    }
    return card
  }
}

/** Each card's lines, in either revision, every relationship that isn't containment and joins two cards. */
function linesOf(model: ComparisonModel, card: (id: string) => string): Map<string, Line[]> {
  const lines = new Map<string, Line[]>()
  const seen = new Set<string>()
  for (const side of sides) {
    const contains = isContainment(model[side])
    const rowOf = model.entityRow[side]
    for (const row of model.relationships) {
      const item = row[side]
      if (!item || contains(item)) continue
      const from = rowOf.get(item.from),
        to = rowOf.get(item.to)
      if (from === undefined || to === undefined) continue
      const [fromCard, toCard] = [card(from), card(to)]
      if (fromCard === toCard) continue
      for (const [own, end, other, otherCard, direction] of [
        [fromCard, from, to, toCard, 'out'],
        [toCard, to, from, fromCard, 'in'],
      ] as const) {
        const key = `${own}\n${row.id}\n${direction}`
        if (seen.has(key)) continue
        seen.add(key)
        lines.set(own, [
          ...(lines.get(own) ?? []),
          {row: row.id, end, other, otherCard, direction, kind: item.kind, changed: isScopeChange(row)},
        ])
      }
    }
  }
  return lines
}

/** What a scope draws: what it shows, and where a canvas keeps parts whole (`parts` `whole`), every part of a card it shows. */
function drawnRows(model: ComparisonModel, shown: ReadonlySet<string>, parts: ScopedParts): Set<string> {
  const drawn = new Set(shown)
  if (parts !== 'whole') return drawn
  const contained = partsOf(model)
  const stack = [...shown]
  for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
    for (const child of contained.get(id) ?? []) {
      if (drawn.has(child)) continue
      drawn.add(child)
      stack.push(child)
    }
  }
  return drawn
}

/** Whether a scope draws a line: both its ends are drawn, and it is unchanged or the scope shows it. */
const lineDrawn = (line: Line, drawn: ReadonlySet<string>) =>
  drawn.has(line.end) && drawn.has(line.other) && (!line.changed || drawn.has(line.row))

/**
 * The connection rule: the cards a scope draws (`shown`, by the canvas's `parts` policy) that have a line in All (a
 * relationship to another card, containment aside) and none drawn, by row ID. A card connected to nothing in All is
 * connected to nothing in the Changes scope; any other card the scope draws keeps a line (`connectingContext`). A card
 * drawn around other drawn cards is connected through them (`holdsDrawn`): it is drawn to place them.
 */
export function unconnectedCards(model: ComparisonModel, shown: ReadonlySet<string>, parts: ScopedParts = 'omit'): string[] {
  const card = cardOf(model, parts)
  const lines = linesOf(model, card)
  const drawn = drawnRows(model, shown, parts)
  const cards = new Set(model.entities.filter(row => drawn.has(row.id)).map(row => card(row.id)))
  const holding = holdsDrawn(model, cards)
  return [...cards].filter(id => {
    const own = lines.get(id) ?? []
    return own.length > 0 && !holding.has(id) && !own.some(line => lineDrawn(line, drawn))
  })
}

/**
 * What a subset canvas adds to a scope so that it keeps the connection rule (`unconnectedCards`): each card it would
 * draw connected to nothing, though All connects it, keeps its unchanged lines and the neighbours at their other ends,
 * one step out. An endpoint whose style changed, with no changed link, keeps its `IRepository → CatalogItem` and
 * `applies → Specification`. A card the scope already connects (by a change, or the path a renderer names) brings
 * nothing: its unchanged neighbours are not what changed.
 *
 * A neighbour another drawn card needs (shared: another unconnected card's neighbour too, or linked to a card the scope
 * draws) is drawn on its own, as it says how the changes relate. The rest, a card's neighbours nothing else needs, are
 * grouped by direction and relationship kind (`group`): `neighbourGroupMinimum` or more of them are drawn as one card,
 * a `NeighbourGroup` (`3 unchanged packages`), which opens in place; fewer are drawn on their own. A neighbour linked to
 * its card more than one way (two directions or kinds) is drawn on its own too, so it is drawn or counted once, never
 * both. Without `group` (a canvas that draws no group cards), every neighbour is drawn on its own.
 *
 * Changed lines a filter left out are not context, and a neighbour never brings neighbours of its own. Returns the rows
 * to draw beyond `shown`, the parts of an unconnected card that carry its lines among them, and the groups.
 */
export function connectingContext(
  model: ComparisonModel,
  shown: ReadonlySet<string>,
  parts: ScopedParts = 'omit',
  group = false,
): ConnectingContext {
  const card = cardOf(model, parts)
  const lines = linesOf(model, card)
  const drawn = drawnRows(model, shown, parts)
  const anchors = unconnectedCards(model, shown, parts)
  const anchored = new Set(anchors)
  // Each neighbour card's anchors, and each anchor's unchanged lines.
  const reach = new Map<string, Set<string>>()
  const offered = new Map<string, Line[]>()
  for (const anchor of anchors) {
    const own = (lines.get(anchor) ?? []).filter(line => !line.changed)
    offered.set(anchor, own)
    for (const line of own) reach.set(line.otherCard, new Set([...(reach.get(line.otherCard) ?? []), anchor]))
  }
  const drawnCards = new Set(model.entities.filter(row => drawn.has(row.id)).map(row => card(row.id)))
  const shared = (neighbour: string, anchor: string) =>
    (reach.get(neighbour)?.size ?? 0) > 1 ||
    drawnCards.has(neighbour) ||
    (lines.get(neighbour) ?? []).some(line => line.otherCard !== anchor && (drawnCards.has(line.otherCard) || anchored.has(line.otherCard)))
  const ids = new Set<string>()
  const add = (line: Line) => {
    for (const id of [line.row, line.end, line.other]) if (!shown.has(id)) ids.add(id)
  }
  const groups = new Map<string, NeighbourGroup>()
  const order = new Map(model.entities.map((row, index) => [row.id, index]))
  const bucket = (anchor: string, line: Line) => JSON.stringify([anchor, line.direction, line.kind])
  for (const anchor of anchors) {
    // The ways (direction and kind) each of the anchor's neighbours is linked to it.
    const ways = new Map<string, Set<string>>()
    for (const line of offered.get(anchor) ?? []) {
      ways.set(line.otherCard, new Set([...(ways.get(line.otherCard) ?? []), bucket(anchor, line)]))
    }
    const sets = new Map<string, Line[]>()
    for (const line of offered.get(anchor) ?? []) {
      if (!group || shared(line.otherCard, anchor) || (ways.get(line.otherCard)?.size ?? 0) > 1) {
        add(line)
        continue
      }
      const key = bucket(anchor, line)
      sets.set(key, [...(sets.get(key) ?? []), line])
    }
    for (const [key, set] of sets) {
      const members = [...new Set(set.map(line => line.other))].toSorted((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0))
      if (members.length < neighbourGroupMinimum) {
        for (const line of set) add(line)
        continue
      }
      const [first] = set
      if (!first) continue
      const id = `${neighbourGroupPrefix}${key}`
      groups.set(id, {id, anchor, direction: first.direction, kind: first.kind, members, links: [...new Set(set.map(line => line.row))]})
      // The group's link starts at the anchor's own row (a part, where parts are drawn in their card).
      for (const line of set) if (!shown.has(line.end)) ids.add(line.end)
    }
  }
  return {ids: [...ids], groups}
}
