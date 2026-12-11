// A composition's folds (see `foldModules`) applied to what it draws: each fold's card in place of its units, the links
// moved onto the cards, and the modules the person opened kept findable however the cap draws them.
import {foldId, isFoldId, type DiFold, type DiModuleFolds} from './modules.js'
import type {DiUnit} from './model.js'
import type {DiComposition, UnionLink} from './union.js'

/** A fold's card: its module's name in place of an implementation, standing for every part of its units. */
export function foldUnit(fold: DiFold, units: ReadonlyMap<string, DiUnit>): DiUnit {
  return {
    id: fold.id,
    implementation: fold.module,
    lifetime: 'unknown',
    registrations: fold.members.length,
    entries: [],
    parts: fold.members.flatMap(id => units.get(id)?.parts ?? []),
  }
}

/** How many registrations `ids`' units hold: each lists every registration of its service. */
export function registrationsOf(ids: readonly string[], unitOf: (id: string) => DiUnit | undefined): number {
  return ids.reduce((sum, id) => sum + Math.max(1, unitOf(id)?.registrations ?? 1), 0)
}

/**
 * The cards drawn, and the folds among them: each module the person opened that the cap (`diCap`) leaves none of
 * drawn is drawn folded again, as one card standing for all of it, so it can still be found, and opened or folded,
 * in the room the cap kept for it, never past `limit` cards.
 */
export function keepOpened(
  ids: readonly string[],
  modules: DiModuleFolds,
  open: ReadonlySet<string>,
  unitOf: (id: string) => DiUnit | undefined,
  /** The most cards drawn: the cap left room for these, unless the changes alone took it. */
  limit: number,
): {ids: string[]; folds: Map<string, DiFold>} {
  const drawn = new Set(ids)
  const folds = new Map([...modules.folds].filter(([id]) => drawn.has(id)))
  const kept = [...ids]
  for (const [module, members] of modules.groups) {
    const id = foldId(module)
    if (!open.has(id) || members.some(member => drawn.has(member)) || kept.length >= limit) continue
    folds.set(id, {id, module, members, partial: false, registrations: registrationsOf(members, unitOf)})
    kept.push(id)
  }
  return {ids: kept, folds}
}

/**
 * The composition with each fold's units drawn as its card (`foldModules`): the units drawn, every revision's units and
 * the folds' cards (the units folded stay, for what a card lists of the dependencies it gained or lost), and each link
 * moved onto the card of a unit it joins that is folded, once per pair of cards, side and change, and none inside a
 * fold or between two; a link between units drawn as they are is kept as it is.
 */
export function folded(composition: DiComposition, modules: DiModuleFolds) {
  const {foldOf, folds} = modules
  const drawnAs = (id: string) => foldOf.get(id) ?? id
  const withFolds = (units: Map<string, DiUnit>) =>
    new Map([...units, ...[...folds.values()].map(fold => [fold.id, foldUnit(fold, units)] as const)])
  const seen = new Set<string>()
  const links = composition.links.flatMap((item): UnionLink[] => {
    const [from, to] = [drawnAs(item.link.from), drawnAs(item.link.to)]
    if (from === item.link.from && to === item.link.to) return [item]
    // Between two folds a link is always unchanged (`changedCards` draws both ends of any change): the wiring among
    // folded units isn't drawn, so the arrows left are the ones that place the changes in their modules. Links moved
    // onto a fold are drawn once for each pair of cards, side and change.
    const key = `${from}→${to}:${item.side}:${item.status}`
    if (from === to || seen.has(key) || (folds.has(from) && folds.has(to))) return []
    seen.add(key)
    return [{...item, link: {...item.link, from, to}}]
  })
  return {
    ids: [...composition.ids.filter(id => !foldOf.has(id)), ...folds.keys()],
    before: withFolds(composition.before),
    after: withFolds(composition.after),
    statuses: new Map([
      ...composition.statuses,
      ...[...folds.keys()].map(id => [id, {status: 'unchanged' as const, renamed: false}] as const),
    ]),
    links,
    composed: composition.composed.map(link => ({...link, from: drawnAs(link.from), to: drawnAs(link.to)})),
  }
}

/**
 * The links drawn once the cards are placed: every one but an unchanged link to or from a fold that would point up. A
 * fold stands for the rest of its module, units on both sides of the cards round it (some construct a drawn unit,
 * others are constructed by it), so its links can run both ways round a cycle; the one back up is left out, and every
 * arrow a fold has points down, from the units that construct to the units constructed.
 */
export function foldLinksDown<Link extends {link: {from: string; to: string}; status: string}>(
  links: readonly Link[],
  positions: ReadonlyMap<string, {depth: number}>,
): Link[] {
  const up = ({link, status}: Link) =>
    status === 'unchanged' &&
    (isFoldId(link.from) || isFoldId(link.to)) &&
    (positions.get(link.to)?.depth ?? 0) <= (positions.get(link.from)?.depth ?? 0)
  return links.filter(link => !up(link))
}
