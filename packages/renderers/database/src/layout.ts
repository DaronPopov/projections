import {openingFloorPx} from '@githubnext/projections-renderer-sdk/presentation'
import {createTextSizer, defaultChrome, type CardText, type MeasureText, type RowText, type TextChrome, type TextSizer} from './text.js'
import {columnsLayout} from './columns-layout.js'
import {schemaMetrics, type SchemaLayout, type SchemaModel} from './schema.js'
import {layerDepths} from './schema-model.js'
import {laneAssignments, stackLayout, type LaneSharing} from './stack-layout.js'
import {layoutPlan} from './layout-plan.js'
import {wrapRanks} from './wrapped-ranks.js'

/**
 * Relationship-aware layout for `database/v0`: tables become ERD cards, ranked
 * from referenced (principal) tables on the left to dependent tables on the
 * right, with one link per foreign key drawn between the participating rows.
 * Which arrangement a schema takes at the frame's width is `layoutPlan`'s.
 */

function rankCount(model: SchemaModel): number {
  return model.tables.length ? Math.max(...model.rank.values()) + 1 : 0
}

/**
 * One ranking over every stage: a card's depth among the links of every stage (`layerDepths`), so cards keep their
 * relative columns across the comparison.
 */
function sharedDepths(models: readonly SchemaModel[]): Map<string, number> {
  const tables = [...new Set(models.flatMap(model => model.tables))]
  const edges = new Map<string, {from: string; to: string}>()
  for (const model of models) {
    for (const link of model.links) edges.set(`${link.principal}\u0000${link.dependent}`, {from: link.principal, to: link.dependent})
  }
  return layerDepths(tables, [...edges.values()])
}

/**
 * Every stage's columns from one ranking over all of them (`sharedDepths`), with columns no card of a stage uses closed
 * up. So a card a later stage adds or a dependency it introduces inserts a column
 * rather than reshuffling the others.
 */
/**
 * Every stage's columns from wrapped ranks (`wrapRanks`), with no column closed up: a column a stage leaves empty stays
 * as a gap. Closing it would slide every card right of it sideways by a column, its links sweeping behind the cards
 * they pass, while a stage of a large grid can spare a column's room.
 */
function fixedColumns(models: readonly SchemaModel[], column: ReadonlyMap<string, number>): SchemaModel[] {
  return models.map(model => ({...model, rank: new Map(model.tables.map(table => [table, column.get(table) ?? 0]))}))
}

function stageRanks(models: readonly SchemaModel[], column: ReadonlyMap<string, number>): SchemaModel[] {
  return models.map(model => {
    const used = [...new Set(model.tables.map(table => column.get(table)!))].toSorted((a, b) => a - b)
    const dense = new Map(used.map((value, index) => [value, index]))
    return {...model, rank: new Map(model.tables.map(table => [table, dense.get(column.get(table)!)!]))}
  })
}

/**
 * Lays out every state with the same mode and card width, so they share a
 * frame of reference. Stages are laid out from the last back to the first,
 * and each keeps the cards the next one shows in that one's order (see
 * `keepOrder`), so the same cards never swap places between Before and After.
 */
export function layoutStates(
  source: readonly SchemaModel[],
  available: number,
  links: boolean,
  measure?: MeasureText,
  chrome?: TextChrome,
  extra?: (card: string) => Pick<CardText, 'status' | 'rename'>,
): SchemaLayout[] {
  const sizer = stageSizer(source, measure, chrome, extra)
  const {maxStackedCard} = schemaMetrics
  const depth = sharedDepths(source)
  const models = stageRanks(source, depth)
  // What the widest card needs to show its text on one line; `layoutPlan` gives cards that where the frame has room, and
  // with less, text wraps and rows grow.
  const need = Math.max(
    0,
    ...[...new Set(models.flatMap(model => model.tables))].map(card =>
      sizer.cardNeed(card, [...new Set(models.flatMap(model => model.columns.get(card) ?? []))]),
    ),
  )
  const ranks = Math.max(1, ...models.map(rankCount))
  const backwards = (
    stages: readonly SchemaModel[],
    layout: (model: SchemaModel, later: ReadonlyMap<string, number> | undefined) => SchemaLayout,
  ) => {
    const result: SchemaLayout[] = []
    let later: Map<string, number> | undefined
    for (let index = stages.length - 1; index >= 0; index--) {
      const placed = layout(stages[index]!, later)
      result[index] = placed
      later = new Map([...placed.tables].map(([id, box]) => [id, box.y]))
    }
    return result
  }
  const plan = layoutPlan(available, {
    ranks,
    need,
    floor: openingFloorPx / (chrome ?? defaultChrome).smallestText,
    selfLoops: links && models.some(model => model.links.some(link => link.dependent === link.principal)),
    lanes: sharing =>
      !links
        ? 0
        : Math.max(
            0,
            ...models.flatMap(model =>
              [...laneAssignments(model, maxStackedCard, sizer, undefined, sharing).values()].map(index => index + 1),
            ),
          ),
    ...(links ? {placedLanes: (sharing: LaneSharing, cardWidth: number) => placedLanes(models, cardWidth, sizer, sharing)} : {}),
  })
  if (plan.mode === 'columns') return backwards(models, (model, later) => columnsLayout(model, plan.cardWidth, sizer, later))
  if (plan.mode === 'stack') {
    // The plan's gutter holds every stage's lanes as placed (`LayoutDemand.placedLanes`); without links, it has none.
    const {cardWidth, gutter, sharing} = plan
    return backwards(models, (model, later) => stackLayout(model, cardWidth, gutter, sizer, later, sharing))
  }
  const wrapped = fixedColumns(source, wrapRanks(models, depth, plan.cardWidth, plan.room, sizer))
  return backwards(wrapped, (model, later) => columnsLayout(model, plan.cardWidth, sizer, later, 'above'))
}

/**
 * The most lanes any stage of a stack takes as it is placed: from the last stage back, each keeping the next one's
 * order (`keepOrder`), at the card width it is placed with. The plan's lanes (`layoutPlan`) take each stage in its own
 * order at the widest stacked card, which a stage kept in the next one's order can outgrow; a gutter this wide holds
 * every stage's lanes, so no trunk runs outside the frame.
 */
function placedLanes(models: readonly SchemaModel[], cardWidth: number, sizer: TextSizer, sharing: LaneSharing): number {
  let most = 0
  let later: Map<string, number> | undefined
  for (const model of models.toReversed()) {
    most = Math.max(most, 0, ...[...laneAssignments(model, cardWidth, sizer, later, sharing).values()].map(lane => lane + 1))
    later = new Map([...stackLayout(model, cardWidth, 0, sizer, later, sharing).tables].map(([id, box]) => [id, box.y]))
  }
  return most
}

/** Sizes cards and rows from what every stage shows, so a card or row fits each version it has. */
function stageSizer(
  models: readonly SchemaModel[],
  measure?: MeasureText,
  chrome?: TextChrome,
  extra?: (card: string) => Pick<CardText, 'status' | 'rename'>,
): TextSizer {
  const cards = new Map<string, CardText[]>()
  const rows = new Map<string, RowText[]>()
  const add = <T>(map: Map<string, T[]>, id: string, value: T) => map.set(id, [...(map.get(id) ?? []), value])
  for (const model of models) for (const [id, text] of model.texts.cards) add(cards, id, {...text, ...extra?.(id)})
  for (const model of models) for (const [id, text] of model.texts.rows) add(rows, id, text)
  return createTextSizer(
    id => cards.get(id) ?? [],
    id => rows.get(id) ?? [],
    measure,
    chrome,
  )
}
