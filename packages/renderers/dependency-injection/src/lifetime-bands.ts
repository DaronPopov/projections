// The lifetime bands layout (the `layout` control's `lifetimes`): a row for each lifetime, longest-lived on top, and in
// each row the cards in columns by how deep the composition resolves them. A dependency that keeps its row or climbs is
// one the container can satisfy; one that leaves the singleton row for the scoped one is captive.
import type {ControlValue, RendererControl} from '@githubnext/projections-renderer-sdk/protocol'
import {compareIds} from '@githubnext/projections-renderer-kit'
import {bandMetrics, bandStackFloor} from './constants.js'
import {diMetrics} from './geometry.js'
import type {DiUnit, Lifetime} from './model.js'

export {bandMetrics} from './constants.js'

/** How the composition is laid out: the layered `composition` (the default), or `lifetimes`, in lifetime bands. */
export type DiLayout = 'composition' | 'lifetimes'

/**
 * The host-drawn Layout setting. The composition stays the default; the bands are a choice a person or a definition's
 * `rendererOptions` (`layout: lifetimes`) makes.
 */
export const layoutControl: RendererControl = {
  id: 'layout',
  label: 'Layout',
  description: 'Lay services out as the composition, or in a row per lifetime so a dependency that outlives what it holds stands out',
  type: 'choice',
  group: 'layout',
  groupLabel: 'Layout',
  default: 'composition',
  choices: [
    {value: 'composition', label: 'Composition'},
    {value: 'lifetimes', label: 'Lifetime bands'},
  ],
}

/** The layout the controls ask for: `lifetimes` only when chosen, so anything else is the composition. */
export function diLayoutOf(controls: Readonly<Record<string, ControlValue>> | undefined): DiLayout {
  return controls?.layout === 'lifetimes' ? 'lifetimes' : 'composition'
}

/** The bands, top to bottom: longest-lived first, and implementations no registration resolves last. */
export const bandOrder: readonly Lifetime[] = ['singleton', 'scoped', 'transient', 'unknown']

/**
 * Whether a dependency is captive: a singleton that injects a scoped service keeps the one instance it was given for
 * the life of the application, past the scope that owns it. This is the rule the containers enforce themselves
 * (.NET's `ValidateScopes`, Spring refusing a request-scoped bean in a singleton without a scoped proxy), so it is only
 * that pair: a transient takes the lifetime of whatever holds it, a scoped service may hold a transient, and a
 * proxied scoped service (`DiUnit.proxied`) resolves the current scope's instance on every call. A NestJS provider
 * that injects a request-scoped one is re-created per request (`declaredLifetime`), so its `lifetime` is already
 * scoped and it is never captive.
 */
export function isCaptive(from: Pick<DiUnit, 'lifetime'> | undefined, to: Pick<DiUnit, 'lifetime' | 'proxied'> | undefined): boolean {
  return from?.lifetime === 'singleton' && to?.lifetime === 'scoped' && !to.proxied
}

/** A slot's key: the unit's ID, or, for a unit whose lifetime changed, the ID and the revision whose band holds it. */
export const slotKey = (id: string, side?: 'before' | 'after') => (side ? `${id}@${side}` : id)

/** A box in content units, by its top-left corner. */
export interface BandBox {
  x: number
  y: number
  width: number
  height: number
}

/** Where a unit sits: one slot, or, when its lifetime changed, one in each revision's band (`moved`). */
export interface BandSlots {
  before?: BandBox | undefined
  after?: BandBox | undefined
  /** Whether the unit sits in a different band in each revision: it moves between them. */
  moved: boolean
  /** The column, from the left (`BandLayout.columns`): its depth's, or one of them when the depth wraps. */
  column: number
}

/** A band: the lifetime it holds, its scope names when the container says more, and its extent top to bottom. */
export interface Band {
  lifetime: Lifetime
  /** The containers' own scope names its cards use (`request`), when every card in the band that has one agrees. */
  scope?: string | undefined
  top: number
  bottom: number
  /** Where its cards start and end, inside its padding (the corridors runs cross it by). */
  contentTop: number
  contentBottom: number
}

export interface BandLayoutInput {
  ids: readonly string[]
  before: ReadonlyMap<string, DiUnit>
  after: ReadonlyMap<string, DiUnit>
  /** Each unit's depth: how deep the composition resolves it (the layered layout's `layerDepths`). */
  depth: ReadonlyMap<string, number>
  /** Each unit's order across its depth (the layered layout's order across its layer), smaller first. */
  order: ReadonlyMap<string, number>
  /** A slot's card height: a diff card is as tall as its text. */
  heightOf: (id: string, side: 'before' | 'after') => number
  /** Lanes each band's top and bottom padding must hold for the runs that cross it (`bandCorridors`), by band. */
  corridors?: ReadonlyMap<Lifetime, {above: number; below: number}> | undefined
  /** Each gap between columns' width, from the gap after the first column; `bandMetrics.columnGap` where not given. */
  gaps?: readonly number[] | undefined
  /** The most cards a cell stacks before its depth wraps into another column; by default from the cards' number. */
  stack?: number | undefined
}

export interface BandLayout {
  slots: Map<string, BandSlots>
  bands: Band[]
  /** Each column's left edge: a depth takes one, or more when a cell of it stacks more than `stack` cards. */
  columns: number[]
  /** Each column's depth. */
  depths: number[]
  /** Each gap between columns: its left and right edges (the right card edge of one column, the left of the next). */
  gaps: {left: number; right: number}[]
  /** The band labels' column, at the left of the first column of cards. */
  gutter: {left: number; right: number}
  /** Everything drawn: the gutter, the bands and the cards. */
  bounds: BandBox
}

/** A gap's width: room for its lanes and a lead on each side, at least `bandMetrics.columnGap`. */
export function bandGapWidth(lanes: number): number {
  return Math.max(bandMetrics.columnGap, 2 * bandMetrics.laneLead + Math.max(0, lanes - 1) * bandMetrics.laneSpacing)
}

/** A band's padding above or below its cards: room for its corridor's lanes. */
export function bandPadding(lanes: number): number {
  return bandMetrics.padding + Math.max(0, lanes) * bandMetrics.laneSpacing
}

/** The most cards a cell stacks: `bandStackFloor`, or about the square root of the cards drawn, so a large composition stays square. */
export const bandStack = (cards: number) => Math.max(bandStackFloor, Math.ceil(Math.sqrt(cards)))

/** A band's cell: its part of a depth's columns. */
const cellKey = (lifetime: Lifetime, at: number) => `${lifetime}|${at}`
const rank = (lifetime: Lifetime) => bandOrder.indexOf(lifetime)

/**
 * Lays the units out in lifetime bands. Every band either revision uses is a row, top to bottom by `bandOrder`; every
 * depth of the composition is a column, left to right; and a cell (a band's part of a column) stacks its cards top
 * down in the layered layout's order across their layer, so the crossings that layout removed stay removed. A depth
 * whose fullest cell holds more than `stack` cards wraps into as many columns as it needs, its cells shared evenly.
 * A unit whose lifetime changed holds a slot in both revisions' bands, each in its depth's first column and at the end
 * of its cell nearer the other, so it moves straight up or down between them and crosses no card; both slots are kept
 * in both revisions, as the composition keeps a card's place, so the layout is the same at every progress.
 */
export function layoutBands(input: BandLayoutInput): BandLayout {
  const {ids, before, after, depth} = input
  const {cells, bands, sides} = bandCells(input)
  const depthCount = Math.max(0, ...ids.map(id => (depth.get(id) ?? 0) + 1))
  const stackLimit = Math.max(1, input.stack ?? bandStack(ids.length))
  // Each depth's columns: as many as its fullest cell needs.
  const wraps = Array.from({length: depthCount}, (_, at) =>
    Math.max(1, ...bands.map(lifetime => Math.ceil((cells.get(cellKey(lifetime, at))?.length ?? 0) / stackLimit))),
  )
  const firstColumn = wraps.map((_, at) => wraps.slice(0, at).reduce((sum, count) => sum + count, 0))
  const {columns, depths, gaps, right} = bandColumns(wraps, firstColumn, input.gaps)
  const heightIn = (member: BandMember) => input.heightOf(member.id, member.side ?? (after.has(member.id) ? 'after' : 'before'))

  // Bands top to bottom, each as tall as its tallest stack and its padding.
  const placed: Band[] = []
  const slots = new Map<string, BandSlots>()
  let y = 0
  for (const lifetime of bands) {
    const corridor = input.corridors?.get(lifetime)
    const contentTop = y + bandPadding(corridor?.above ?? 0)
    const stacks = wraps.flatMap((count, at) =>
      stackColumns(cells.get(cellKey(lifetime, at)) ?? [], count, input.order).map((members, index) => ({
        members,
        column: (firstColumn[at] ?? 0) + index,
      })),
    )
    let tallest = 0
    for (const {members, column} of stacks) {
      let cardTop = contentTop
      for (const member of members) {
        const box = {x: columns[column] ?? 0, y: cardTop, width: diMetrics.width, height: heightIn(member)}
        slots.set(member.id, placeSlot(slots.get(member.id) ?? {moved: false, column}, member, box, sides.get(member.id)))
        cardTop += box.height + bandMetrics.stackGap
      }
      tallest = Math.max(tallest, cardTop - bandMetrics.stackGap - contentTop)
    }
    const contentBottom = contentTop + tallest
    const bottom = contentBottom + bandPadding(corridor?.below ?? 0)
    placed.push({lifetime, scope: bandScope(lifetime, ids, before, after), top: y, bottom, contentTop, contentBottom})
    y = bottom + bandMetrics.bandGap
  }
  const height = placed.at(-1)?.bottom ?? 0
  return {
    slots,
    bands: placed,
    columns,
    depths,
    gaps,
    gutter: {left: 0, right: bandMetrics.gutter},
    bounds: {x: 0, y: 0, width: right, height},
  }
}

/** A card in a band's cell: its unit, the revision whose band it is (when its lifetime changed), and the way it moves. */
interface BandMember {
  id: string
  side: 'before' | 'after' | undefined
  /** -1 when it moves up to a longer-lived band, 1 down to a shorter-lived one, 0 when it stays. */
  toward: number
}

/** Each band's cells, by band and depth, the bands either revision uses in order, and each unit's lifetimes. */
function bandCells({ids, before, after, depth}: BandLayoutInput) {
  const used = new Set<Lifetime>()
  const cells = new Map<string, BandMember[]>()
  const sides = new Map<string, {before?: Lifetime | undefined; after?: Lifetime | undefined}>()
  const add = (id: string, at: number, lifetime: Lifetime, side: BandMember['side'], other?: Lifetime) => {
    used.add(lifetime)
    const toward = other === undefined ? 0 : Math.sign(rank(other) - rank(lifetime))
    cells.set(cellKey(lifetime, at), [...(cells.get(cellKey(lifetime, at)) ?? []), {id, side, toward}])
  }
  for (const id of ids) {
    const a = before.get(id)?.lifetime,
      b = after.get(id)?.lifetime
    sides.set(id, {before: a, after: b})
    const at = depth.get(id) ?? 0
    if (a !== undefined && b !== undefined && a !== b) {
      add(id, at, a, 'before', b)
      add(id, at, b, 'after', a)
    } else {
      const lifetime = b ?? a
      if (lifetime !== undefined) add(id, at, lifetime, undefined)
    }
  }
  return {cells, bands: bandOrder.filter(lifetime => used.has(lifetime)), sides}
}

/** The columns left to right after the label gutter, each a card wide, and the gaps between them as wide as given. */
function bandColumns(wraps: readonly number[], firstColumn: readonly number[], widths: readonly number[] | undefined) {
  const columns: number[] = []
  const depths: number[] = []
  const gaps: {left: number; right: number}[] = []
  const count = wraps.reduce((sum, wrap) => sum + wrap, 0)
  let x = bandMetrics.gutter
  for (let column = 0; column < count; column++) {
    columns.push(x)
    depths.push(firstColumn.findLastIndex(first => first <= column))
    x += diMetrics.width
    if (column < count - 1) {
      const width = widths?.[column] ?? bandMetrics.columnGap
      gaps.push({left: x, right: x + width})
      x += width
    }
  }
  return {columns, depths, gaps, right: x}
}

/**
 * A cell's cards in its depth's `count` columns: those moving up first and those moving down last, in the first column,
 * so they sit nearest the band they move to; the rest in the layout's order, filling the columns evenly.
 */
function stackColumns(members: readonly BandMember[], count: number, order: ReadonlyMap<string, number>): BandMember[][] {
  const sorted = members.toSorted((x, y) => (order.get(x.id) ?? 0) - (order.get(y.id) ?? 0) || compareIds(x.id, y.id))
  const up = sorted.filter(member => member.toward < 0),
    down = sorted.filter(member => member.toward > 0),
    rest = sorted.filter(member => member.toward === 0)
  if (count <= 1) return [[...up, ...rest, ...down]]
  const first = Math.max(0, Math.ceil(members.length / count) - up.length - down.length)
  const remaining = rest.slice(first)
  const each = Math.ceil(remaining.length / (count - 1))
  return [
    [...up, ...rest.slice(0, first), ...down],
    ...Array.from({length: count - 1}, (_, index) => remaining.slice(index * each, (index + 1) * each)),
  ]
}

/** A unit's slots with `member` placed at `box`: in its revision's band, or in both revisions' when it stays. */
function placeSlot(
  slot: BandSlots,
  member: BandMember,
  box: BandBox,
  sides: {before?: Lifetime | undefined; after?: Lifetime | undefined} | undefined,
): BandSlots {
  if (member.side) return {...slot, [member.side]: box, moved: true}
  return {...slot, ...(sides?.before === undefined ? {} : {before: box}), ...(sides?.after === undefined ? {} : {after: box})}
}

/** The scope name a band's cards share (`request`), when each of them that has one has the same, else none. */
function bandScope(
  lifetime: Lifetime,
  ids: readonly string[],
  before: ReadonlyMap<string, DiUnit>,
  after: ReadonlyMap<string, DiUnit>,
): string | undefined {
  const scopes = new Set<string>()
  for (const id of ids) {
    for (const unit of [before.get(id), after.get(id)]) if (unit?.lifetime === lifetime && unit.scope) scopes.add(unit.scope)
  }
  return scopes.size === 1 ? [...scopes][0] : undefined
}
