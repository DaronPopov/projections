import {compareIds, isFold, isMassFold} from '@githubnext/projections-renderer-kit'
import type {CardText, RowText} from './text.js'
import {columnType} from './types.js'
import type {SchemaKeyRow, SchemaModel, SchemaRowKind, SchemaState} from './schema.js'
import {enumValueId, enumValues, isCard, isColumn, isEnum, isTable, keyOrder, keyType} from './vocabulary.js'
import {keyRowsOf, keysOf, primaryColumns} from './schema-keys.js'
import {columnMarkers, linksOf} from './schema-links.js'
/**
 * Longest-path depth from the roots. Where edges close a cycle (tables that reference each other), the edge a
 * depth-first walk closes it with counts reversed, so every edge joins nodes of different depths: no relationship ever
 * links two cards of one rank, which would have to run behind the cards between them. The walk takes nodes and their
 * neighbours in ID order, so the depths depend on the graph alone, never on the order nodes and edges are listed (a
 * comparison and its reverse rank alike).
 */
export function layerDepths(nodes: readonly string[], edges: readonly {from: string; to: string}[]): Map<string, number> {
  const outgoing = new Map(nodes.map(id => [id, [] as string[]]))
  for (const edge of edges) {
    if (edge.from !== edge.to && outgoing.has(edge.to) && !outgoing.get(edge.from)?.includes(edge.to)) {
      outgoing.get(edge.from)?.push(edge.to)
    }
  }
  for (const children of outgoing.values()) children.sort(compareIds)
  const acyclic = new Map(nodes.map(id => [id, new Set<string>()]))
  const walked = new Map<string, 'open' | 'done'>()
  for (const root of nodes.toSorted(compareIds)) {
    if (walked.has(root)) continue
    walked.set(root, 'open')
    const path = [{id: root, next: 0}]
    while (path.length) {
      const top = path.at(-1)!
      const children = outgoing.get(top.id)!
      if (top.next === children.length) {
        walked.set(top.id, 'done')
        path.pop()
        continue
      }
      const child = children[top.next++]!
      // An edge back into the walk's own path closes a cycle: it counts the other way.
      if (walked.get(child) === 'open') acyclic.get(child)!.add(top.id)
      else {
        acyclic.get(top.id)!.add(child)
        if (!walked.has(child)) {
          walked.set(child, 'open')
          path.push({id: child, next: 0})
        }
      }
    }
  }
  const incoming = new Map(nodes.map(id => [id, 0]))
  for (const children of acyclic.values()) for (const child of children) incoming.set(child, incoming.get(child)! + 1)
  const depth = new Map<string, number>()
  const queue = nodes.filter(id => incoming.get(id) === 0)
  for (const id of queue) depth.set(id, 0)
  // The queue grows as it is read: an array's iterator reaches the items pushed during the loop.
  for (const id of queue) {
    for (const child of acyclic.get(id)!) {
      depth.set(child, Math.max(depth.get(child) ?? 0, depth.get(id)! + 1))
      incoming.set(child, incoming.get(child)! - 1)
      if (incoming.get(child) === 0) queue.push(child)
    }
  }
  return depth
}

/** A state's cards (tables, views and enums, in ID order) and the columns each table holds. */
export function cardsOf(state: SchemaState) {
  const nodes = state.entities
  const tables = [...nodes]
    .filter(([, entity]) => isCard(entity))
    .map(([id]) => id)
    .toSorted(compareIds)
  const tableSet = new Set(tables)
  const columnsOf = new Map(tables.map(id => [id, [] as string[]]))
  const tableOf = new Map<string, string>()
  for (const edge of state.relationships) {
    if (tableSet.has(edge.from) && isTable(nodes.get(edge.from)) && isColumn(nodes.get(edge.to)) && !tableOf.has(edge.to)) {
      columnsOf.get(edge.from)!.push(edge.to)
      tableOf.set(edge.to, edge.from)
    }
  }
  const columnNamed = (table: string, name: string) => columnsOf.get(table)?.find(id => nodes.get(id)!.label === name)
  return {nodes, tables, tableSet, columnsOf, tableOf, columnNamed}
}

export type Cards = ReturnType<typeof cardsOf>

/** Each card's rows: a table's columns then its keys in kind order, an enum's values. */
function cardRows(
  {nodes, tables}: Cards,
  ordered: ReadonlyMap<string, string[]>,
  keyRows: ReadonlyMap<string, SchemaKeyRow>,
  rowsOf: ReadonlyMap<string, string[]>,
) {
  const kinds = new Map<string, SchemaRowKind>()
  const values = new Map<string, string>()
  const columns = new Map<string, string[]>()
  for (const table of tables) {
    if (isEnum(nodes.get(table))) {
      const ids = enumValues(nodes.get(table)!).map(value => {
        const id = enumValueId(table, value)
        values.set(id, value)
        kinds.set(id, 'value')
        return id
      })
      columns.set(table, ids)
      continue
    }
    const keys = (rowsOf.get(table) ?? []).toSorted((a, b) => {
      const order = (id: string) => {
        const index = keyOrder.indexOf(keyType(nodes.get(id)!))
        return index < 0 ? keyOrder.length : index
      }
      return order(a) - order(b) || compareIds(keyRows.get(a)!.text, keyRows.get(b)!.text) || compareIds(a, b)
    })
    for (const key of keys) kinds.set(key, 'key')
    columns.set(table, [...ordered.get(table)!, ...keys])
  }
  return {kinds, values, columns}
}

/** What each card and row shows in this state, for sizing them. */
function cardTexts(
  {nodes, tables}: Cards,
  columns: ReadonlyMap<string, string[]>,
  keyRows: ReadonlyMap<string, SchemaKeyRow>,
  values: ReadonlyMap<string, string>,
) {
  const texts = {cards: new Map<string, CardText>(), rows: new Map<string, RowText>()}
  for (const table of tables) {
    const entity = nodes.get(table)!
    texts.cards.set(table, {label: entity.label, kind: entity.kind === 'view' || entity.kind === 'enum' ? entity.kind : undefined})
    // What a row's text is, by its kind. A fold, of the columns the Changes scope leaves out or of rows removed (or
    // added) together, is one line of words, measured as a value is.
    const rowText = (id: string) => {
      const key = keyRows.get(id)
      if (isFold(id) || isMassFold(id)) return {kind: 'value', text: nodes.get(id)!.label} as const
      if (key) return {kind: 'key', text: key.text, name: key.name} as const
      if (values.has(id)) return {kind: 'value', text: values.get(id)!} as const
      return {kind: 'column', name: nodes.get(id)!.label, type: columnType(nodes.get(id)!)} as const
    }
    for (const id of columns.get(table)!) texts.rows.set(id, rowText(id))
  }
  return texts
}

/** Cards, their ordered rows, key roles and markers, and foreign-key and enum links of one state. */
export function buildModel(state: SchemaState): SchemaModel {
  const cards = cardsOf(state)
  const {nodes, tables, tableOf} = cards
  const {owners, keyColumns} = keysOf(state, cards)
  const {primary, singlePrimary} = primaryColumns(cards, keyColumns)
  const {links, foreign} = linksOf(state, cards)
  const {roles, markers, ordered} = columnMarkers(cards, primary, singlePrimary, foreign)
  const {keyRows, rowsOf} = keyRowsOf(nodes, keyColumns, owners, markers)
  const {kinds, values, columns} = cardRows(cards, ordered, keyRows, rowsOf)
  const rank = layerDepths(
    tables,
    links.map(link => ({from: link.principal, to: link.dependent})),
  )
  const held = new Set([...keyRows.keys(), ...[...markers.values()].flatMap(marker => (marker.key ? [marker.key] : []))])
  const others = [...nodes]
    .filter(([id, entity]) => !isCard(entity) && !isColumn(entity) && !tableOf.has(id) && !held.has(id))
    .map(([id]) => id)
  const texts = cardTexts(cards, columns, keyRows, values)
  return {tables, columns, kinds, roles, markers, keyRows, values, links, rank, others, texts}
}
