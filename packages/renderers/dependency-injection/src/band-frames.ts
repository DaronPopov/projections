// The lifetime bands in motion and at rest: the transition's frames with cards in their bands (`createBandTransition`)
// and diff mode's both revisions at once (`createBandDiff`), each with its links' routes, how captive each link is,
// and the dashed outlines a card leaves in the band it moved from.
import type {DependencyInjectionExtraction} from '@githubnext/projections-schemas'
import {cardBorderOutset, routeBoxEdge, smoothstep, type ComparisonModel, type ScheduledStep} from '@githubnext/projections-renderer-kit'
import {bandRoute, type BandRoute} from './band-path.js'
import {bandScene, type BandScene, type BandSceneLink} from './band-scene.js'
import type {LinkRoute} from './card.js'
import {captiveBeat, captiveBeatSlots} from './constants.js'
import {createDiDiff, type DiDiff} from './diff-model.js'
import {diMetrics} from './geometry.js'
import {isCaptive, type BandBox} from './lifetime-bands.js'
import type {DiUnit} from './model.js'
import {createDiTransition, type DiFrame, type DiLinkFrame, type DiTransition, type DiUnitFrame} from './transition.js'
import {diUnion, type DiUnion} from './union.js'

/** A route in the bands, with where a captive dependency's mark sits on it. */
export type BandLinkRoute = LinkRoute & {mark: BandRoute['mark']}

/** The outline a card leaves in the band it moved from: its Before self, and how far it has gone (0 to 1). */
export interface BandGhost {
  id: string
  unit: DiUnit
  /** The lifetime it has after the change. */
  to: DiUnit['lifetime']
  box: BandBox
  local: number
}

export interface BandFrame extends DiFrame {
  routes: Map<string, BandLinkRoute>
  /** How captive each link is, by key: 1 where a singleton holds a scoped service, 0 where not, between while it changes. */
  captive: Map<string, number>
  ghosts: BandGhost[]
}

export interface BandTransition {
  (progress: number): BandFrame
  /** The composition's transition, which this one places in the bands. */
  base: DiTransition
  scene: BandScene
  /** Whether either revision draws a captive dependency. */
  captive: boolean
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/** A unit in a revision, or in the other when that revision doesn't have it. */
const unitIn = (union: Pick<DiUnion, 'before' | 'after'>, side: 'before' | 'after', id: string) =>
  side === 'before' ? (union.before.get(id) ?? union.after.get(id)) : (union.after.get(id) ?? union.before.get(id))

/** Whether a link is captive in a revision (`isCaptive`, of its ends as that revision has them). */
export const captiveIn = (union: Pick<DiUnion, 'before' | 'after'>, side: 'before' | 'after', from: string, to: string) =>
  isCaptive(unitIn(union, side, from), unitIn(union, side, to)) ? 1 : 0

/** The outline a moved card leaves in its Before band, `local` of the way through its move (none for a card that stays). */
function ghostOf(union: Pick<DiUnion, 'before' | 'after'>, scene: BandScene, id: string, local: number): BandGhost[] {
  const [unit, after] = [union.before.get(id), union.after.get(id)]
  return scene.moved.has(id) && unit && after ? [{id, unit, to: after.lifetime, box: scene.box(id, 'before'), local}] : []
}

/** A drawn link as the bands route it: its ends, its revisions, and how it is drawn (its change, and whether captive). */
function sceneLink(union: Pick<DiUnion, 'before' | 'after'>, item: DiUnion['links'][number]): BandSceneLink {
  const {from, to} = item.link
  const captive = `${captiveIn(union, 'before', from, to)}${captiveIn(union, 'after', from, to)}`
  return {key: item.key, from, to, side: item.side, style: `${item.side}|${item.status}|${captive}`}
}

/** A route around every other card, for a link the bands don't route (a cycle's). */
function aroundCards(link: Pick<DiLinkFrame, 'fromId' | 'toId'>, boxes: ReadonlyMap<string, BandBox>, outset: number): BandLinkRoute {
  const others = [...boxes].filter(([id]) => id !== link.fromId && id !== link.toId)
  const none = {x: 0, y: 0, width: 0, height: 0}
  const routed = routeBoxEdge(
    boxes.get(link.fromId) ?? none,
    boxes.get(link.toId) ?? none,
    others.map(([, box]) => box),
    'curved',
    {},
    outset,
  )
  const edge = 'blocked' in routed ? routed.least : routed
  return {
    ...edge,
    mark: {x: (edge.start.x + edge.end.x) / 2, y: (edge.start.y + edge.end.y) / 2},
    ...('blocked' in routed ? {crossing: routed.crossed.flatMap(index => others[index]?.[0] ?? [])} : {}),
  }
}

/**
 * The transition in lifetime bands: the composition's frames (`createDiTransition`: what shows, how much, and how far
 * each card's step has gone), with each card in its band and a card whose lifetime changed moving straight from its
 * Before slot to its After slot over its step, as its lifetime mark morphs and its label crossfades. Its links move with
 * it (`bandRoute`), a link turns captive (or stops being) with the card whose lifetime makes it so, and the card leaves
 * a dashed outline of its Before self where it was.
 */
export function createBandTransition(
  model: ComparisonModel<DependencyInjectionExtraction>,
  schedule: readonly ScheduledStep[] = [],
  height: number = diMetrics.height,
  outset = cardBorderOutset(),
): BandTransition {
  const union = diUnion(model, height)
  // A step of `captiveBeatSlots` is a captive beat (`diStepSlots`): its cards move first, then its captive arrows turn.
  const beats = new Set(schedule.flatMap(step => ((step.slots ?? 1) >= captiveBeatSlots ? [...step.entities, ...step.relationships] : [])))
  const base = createDiTransition(model, schedule, height, union, (row, local) =>
    beats.has(row) ? Math.min(1, local / captiveBeat.move) : local,
  )
  const scene = bandScene({
    ids: union.ids,
    before: union.before,
    after: union.after,
    composed: union.composed,
    positions: union.positions,
    links: union.links.map(item => sceneLink(union, item)),
    heightOf: () => height,
    states: 'transition',
    outset,
  })
  const [arrowFrom, arrowTo] = captiveBeat.arrow
  /** How captive a moved card has made its links: as it arrives, or once it has landed, in a captive beat. */
  const turnOf = (id: string, travelled: number, progress: number) => {
    if (!scene.moved.has(id)) return 0
    if (!beats.has(base.stepRow(id))) return travelled
    return smoothstep(Math.max(0, Math.min(1, (base.stepMotion(id, progress) - arrowFrom) / (arrowTo - arrowFrom))))
  }
  const captiveEnds = new Map(
    union.links.map(item => [
      item.key,
      {was: captiveIn(union, 'before', item.link.from, item.link.to), now: captiveIn(union, 'after', item.link.from, item.link.to)},
    ]),
  )
  const frame = (progress: number): BandFrame => {
    const at = base(progress)
    // A moving card's own step moves it; a unit in both revisions always has one, unscheduled or not. One that can't
    // travel straight fades out of its Before band and into its After band, so it is in one place or the other.
    const travel = (id: string) => (scene.moved.has(id) ? base.stepLocal(id, progress) : 0)
    const t = (id: string) => (scene.travels.has(id) || !scene.moved.has(id) ? travel(id) : Math.round(travel(id)))
    const fade = (id: string) => (scene.moved.has(id) && !scene.travels.has(id) ? Math.abs(1 - 2 * travel(id)) : 1)
    const boxes = new Map<string, BandBox>()
    const units = at.units.flatMap((unit): DiUnitFrame[] => {
      const from = scene.box(unit.id, 'before'),
        to = scene.box(unit.id, 'after')
      const box = {...from, x: lerp(from.x, to.x, t(unit.id)), y: lerp(from.y, to.y, t(unit.id))}
      const opacity = unit.opacity * fade(unit.id)
      if (opacity <= 0) return []
      boxes.set(unit.id, box)
      return [{...unit, opacity, x: box.x + box.width / 2, y: box.y + box.height / 2}]
    })
    const shown = new Map(units.map(unit => [unit.id, unit.opacity]))
    const links = at.links.flatMap(link => {
      const opacity = Math.min(link.opacity, shown.get(link.fromId) ?? 0, shown.get(link.toId) ?? 0)
      return opacity > 0 ? [{...link, opacity}] : []
    })
    const routes = new Map<string, BandLinkRoute>()
    const captive = new Map<string, number>()
    for (const link of links) {
      const [from, to] = [t(link.fromId), t(link.toId)]
      routes.set(
        link.key,
        scene.others.has(link.key)
          ? aroundCards(link, boxes, outset)
          : bandRoute(scene.geometry[0].get(link.key), scene.geometry[1].get(link.key), {
              from,
              to,
              corridor: scene.moved.has(link.fromId) ? from : to,
            }),
      )
      const {was, now} = captiveEnds.get(link.key) ?? {was: 0, now: 0}
      // A link turns captive as the card whose lifetime makes it so arrives in its band, or once it has, in a captive beat.
      const turn = Math.max(turnOf(link.fromId, from, progress), turnOf(link.toId, to, progress))
      captive.set(link.key, lerp(was, now, was === now ? 0 : turn))
    }
    const ghosts = at.units.flatMap(unit => (travel(unit.id) > 0 ? ghostOf(union, scene, unit.id, travel(unit.id)) : []))
    return {units, links, routes, captive, ghosts}
  }
  return Object.assign(frame, {
    base,
    scene,
    captive: [...captiveEnds.values()].some(({was, now}) => was > 0 || now > 0),
  })
}

export interface BandDiff {
  /** The diff's cards and links, each card at its slot in the bands. */
  diff: DiDiff
  scene: BandScene
  routes: Map<string, BandLinkRoute>
  /** Which links are captive in After, by key. */
  captive: Map<string, number>
  ghosts: BandGhost[]
}

/** The outline a moved card leaves in diff mode: as tall as a transition card, its status in its footer. */
export const ghostHeight = diMetrics.height

/**
 * Diff mode in lifetime bands: both revisions at once (`createDiDiff`'s cards, as tall as their text), each card in its
 * After band (a removed one in its Before band), a card whose lifetime changed with a dashed outline of its Before
 * self in the band it left, and the links Before alone has drawn from where their cards were.
 */
export function createBandDiff(model: ComparisonModel<DependencyInjectionExtraction>, outset = cardBorderOutset()): BandDiff {
  const union = diUnion(model)
  const diff = createDiDiff(model, union)
  const heights = new Map(diff.units.map(unit => [unit.id, unit.height]))
  const moved = (id: string) =>
    union.before.get(id)?.lifetime !== union.after.get(id)?.lifetime && union.before.has(id) && union.after.has(id)
  const scene = bandScene({
    ids: union.ids,
    before: union.before,
    after: union.after,
    composed: union.composed,
    positions: union.positions,
    links: union.links.map(item => sceneLink(union, item)),
    heightOf: (id, side) => (side === 'before' && moved(id) ? ghostHeight : (heights.get(id) ?? diMetrics.height)),
    states: 'diff',
    outset,
  })
  const halfHeight = diMetrics.height / 2
  const units = diff.units.map(unit => {
    const box = scene.box(unit.id, unit.after ? 'after' : 'before')
    return {...unit, x: box.x + box.width / 2, y: box.y + halfHeight}
  })
  const boxes = new Map(units.map(unit => [unit.id, scene.box(unit.id, unit.after ? 'after' : 'before')]))
  const routes = new Map<string, BandLinkRoute>()
  const captive = new Map<string, number>()
  for (const link of diff.links) {
    const before = scene.geometry[0].get(link.key)
    routes.set(
      link.key,
      scene.others.has(link.key) ? aroundCards(link, boxes, outset) : bandRoute(before ?? scene.geometry[1].get(link.key), undefined),
    )
    captive.set(link.key, before ? 0 : captiveIn(union, 'after', link.fromId, link.toId))
  }
  const ghosts = [...scene.moved].flatMap(id => ghostOf(union, scene, id, 1))
  return {diff: {...diff, units}, scene, routes, captive, ghosts}
}
