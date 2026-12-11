// Edge labels (design study, #739): which relationships carry a label, what it says, and where on its route it sits.
import type {Point} from '../edge-arrows.js'
import type {FieldLine} from '../diff/lines.js'
import {sampleSpline, type Spline} from '../splines.js'
import {edgeLabelMetrics, layoutEpsilon} from '../constants.js'

/**
 * Which relationships carry a label:
 * - `minimal` (S1): only those whose two cards are joined by more than one kind of relationship (in either revision).
 * - `needed` (S2): those, and every relationship in a drawing of more than one kind whose kind isn't otherwise clear
 *   (a drawing that colors each kind, with a legend, tells kinds apart by itself).
 * - `comparisons` (S3): those, and every changed relationship, labelled with what changed (`+ waits for`,
 *   `references → waits for`, `conditional: → true`).
 * - `off`: none, as the kit draws today.
 */
export type EdgeLabelScope = 'off' | 'minimal' | 'needed' | 'comparisons'

/**
 * How two kinds joining the same two cards are labelled: `one` (P1) draws them as one route with one pill naming both
 * (`references · waits for`); `each` (P2) keeps a route per relationship, each with its own pill.
 */
export type ParallelLabels = 'one' | 'each'

/**
 * What a label with no room becomes (text is never shrunk to fit): `marker`, a one-letter chip on its route that the
 * key under the drawing names; or `tooltip`, nothing on the route, the key counting what it left out.
 */
export type EdgeLabelFallback = 'marker' | 'tooltip'

/** The study's options (see `edgeLabelStudy`). */
export interface EdgeLabelStudy {
  scope: EdgeLabelScope
  parallel: ParallelLabels
  fallback: EdgeLabelFallback
}

/** The kit's drawing today: no edge labels. */
export const noEdgeLabels: EdgeLabelStudy = {scope: 'off', parallel: 'each', fallback: 'tooltip'}

/**
 * The study's options, from `globalThis.projectionsEdgeLabels` (a partial `EdgeLabelStudy`) when a page sets one, so the
 * study's screenshots can draw every option with the built bundles; otherwise none.
 */
export function edgeLabelStudy(): EdgeLabelStudy {
  const value: unknown = Reflect.get(globalThis, 'projectionsEdgeLabels')
  if (typeof value !== 'object' || value === null) return noEdgeLabels
  return {...noEdgeLabels, ...(value as Partial<EdgeLabelStudy>)}
}

/** A stretch of a label's text in one tone: muted for an unchanged relationship, else its change's hue. */
export type EdgeLabelTone = 'muted' | 'added' | 'removed' | 'modified'

/** A run of a label's text. */
export interface EdgeLabelPart {
  text: string
  tone: EdgeLabelTone
  /** An old value, struck through. */
  struck?: true
}

/** What `edgeLabels` reads from a drawn relationship. */
export interface LabelledEdge {
  /** Its drawn key (a rewired relationship draws two). */
  key: string
  /** The cards it joins, as entity rows. */
  fromId: string
  toId: string
  /** Its kind as drawn (its After revision's, else its Before's). */
  kind: string
  /** Its change as drawn. */
  change: string
  /** What changed in a modified relationship, as field lines (`relationshipLines`). */
  fields?: readonly FieldLine[] | undefined
}

/** What `edgeLabels` knows of the drawing. */
export interface EdgeLabelContext {
  /** Whether a comparison is drawn: only then do labels take change hues or say what changed. */
  comparing: boolean
  /** How many kinds of relationship the drawing draws, in either revision. */
  kinds: number
  /** The drawing tells kinds apart by itself (a color per kind, with a legend). */
  kindsShown: boolean
  /** How many kinds join two cards, in either revision. */
  kindsBetween: (fromId: string, toId: string) => number
  /** A kind in words (`waits-for` → `waits for`). */
  nameOf?: (kind: string) => string
}

/** A label: the relationships it names (more than one when parallel ones are drawn as one), its text and its rank. */
export interface EdgeLabel {
  /** The drawn relationship that carries it. */
  key: string
  /** Every relationship it names, the carrier first. */
  members: string[]
  parts: EdgeLabelPart[]
  /** Its fallback marker's text: each member's kind's letter (see `EdgeLabelKey`). */
  marker: string
  /** Its tone as a marker: the carrier's. */
  tone: EdgeLabelTone
  /** Placed before labels of lower rank: parallel relationships first, then changed ones, then the rest. */
  rank: number
}

/** A letter per kind, for fallback markers, in the order the key lists them. */
export interface EdgeLabelKey {
  letter: string
  name: string
}

/** A kind in words: dashes, underscores and inner capitals become spaces (`dependsOn` → `depends on`). */
export function kindWords(kind: string): string {
  return kind
    .replaceAll(/([a-z])([A-Z])/gu, '$1 $2')
    .replaceAll(/[-_]+/gu, ' ')
    .toLowerCase()
}

const separator: EdgeLabelPart = {text: ' · ', tone: 'muted'}
const changeTones: ReadonlySet<string> = new Set(['added', 'removed', 'modified'])

/** A change's tone: its hue when it is one of the three change hues, else muted. */
function toneOf(change: string): EdgeLabelTone {
  return changeTones.has(change) ? (change as EdgeLabelTone) : 'muted'
}

/** One changed field as text: `+ key: new`, `− key: old`, or `key: ` then the old value struck, `→` and the new one. */
function fieldParts(line: FieldLine, nameOf: (kind: string) => string): EdgeLabelPart[] {
  if (line.summary) return [{text: line.key, tone: 'modified'}]
  if (line.key === 'kind' && line.before !== undefined && line.after !== undefined) {
    return [
      {text: nameOf(line.before), tone: 'removed', struck: true},
      {text: ' → ', tone: 'muted'},
      {text: nameOf(line.after), tone: 'added'},
    ]
  }
  if (line.before === undefined) return [{text: `+ ${line.key}: ${line.after ?? ''}`, tone: 'added'}]
  if (line.after === undefined) return [{text: `− ${line.key}: ${line.before}`, tone: 'removed'}]
  return [
    {text: `${line.key}: `, tone: 'modified'},
    {text: line.before, tone: 'removed', struck: true},
    {text: ' → ', tone: 'muted'},
    {text: line.after, tone: 'added'},
  ]
}

/** Parts joined by the separator. */
function joined(groups: readonly EdgeLabelPart[][]): EdgeLabelPart[] {
  return groups.filter(group => group.length).flatMap((group, index) => (index ? [separator, ...group] : group))
}

/** A label's text cut to `edgeLabelMetrics.maxCharacters`, its last part ending in an ellipsis. */
function cut(parts: readonly EdgeLabelPart[]): EdgeLabelPart[] {
  const result: EdgeLabelPart[] = []
  let room = edgeLabelMetrics.maxCharacters
  for (const part of parts) {
    if (part.text.length <= room) {
      result.push(part)
      room -= part.text.length
      continue
    }
    if (room > 1) result.push({...part, text: `${part.text.slice(0, room - 1)}…`})
    break
  }
  return result
}

/** A label's text as one string, as its tooltip and its width read it. */
export function labelText(label: Pick<EdgeLabel, 'parts'>): string {
  return label.parts.map(part => part.text).join('')
}

/**
 * The labels a drawing's relationships carry (`EdgeLabelStudy`), and the relationships drawn by another's route: with
 * `parallel` `one`, relationships of different kinds from one card to another are drawn as one route, the first's,
 * whose label names each (`references · waits for`), each in its own tone.
 */
export function edgeLabels(
  edges: readonly LabelledEdge[],
  study: EdgeLabelStudy,
  context: EdgeLabelContext,
): {labels: EdgeLabel[]; merged: ReadonlySet<string>; key: EdgeLabelKey[]} {
  if (study.scope === 'off') return {labels: [], merged: new Set(), key: []}
  const nameOf = context.nameOf ?? kindWords
  const parallel = (edge: LabelledEdge) => context.kindsBetween(edge.fromId, edge.toId) > 1
  const kindNamed = (edge: LabelledEdge) =>
    parallel(edge) || (study.scope !== 'minimal' && context.kinds > 1 && !context.kindsShown)
  const tellsChange = (edge: LabelledEdge) => study.scope === 'comparisons' && context.comparing && changeTones.has(edge.change)
  const tone = (edge: LabelledEdge) => (context.comparing ? toneOf(edge.change) : 'muted')
  const partsOf = (edge: LabelledEdge): EdgeLabelPart[] => {
    const name = nameOf(edge.kind)
    if (tellsChange(edge) && edge.change === 'added') return [{text: `+ ${name}`, tone: 'added'}]
    if (tellsChange(edge) && edge.change === 'removed') return [{text: `− ${name}`, tone: 'removed'}]
    const own = kindNamed(edge) ? [{text: name, tone: tone(edge)}] : []
    const changes = tellsChange(edge) ? (edge.fields ?? []).map(line => fieldParts(line, nameOf)) : []
    return joined([own, ...changes])
  }
  // With `one`, the relationships from one card to another, of more than one kind, share the first's route and label.
  const groups = new Map<string, LabelledEdge[]>()
  for (const edge of edges) {
    const pair = study.parallel === 'one' && parallel(edge) ? JSON.stringify([edge.fromId, edge.toId]) : edge.key
    groups.set(pair, [...(groups.get(pair) ?? []), edge])
  }
  const letters = kindLetters([...new Set(edges.map(edge => nameOf(edge.kind)))])
  const labels: EdgeLabel[] = []
  const merged = new Set<string>()
  for (const members of groups.values()) {
    const [carrier] = members as [LabelledEdge, ...LabelledEdge[]]
    for (const other of members.slice(1)) merged.add(other.key)
    const parts = cut(joined(members.map(partsOf)))
    if (!parts.length) continue
    const changed = members.some(member => tellsChange(member))
    labels.push({
      key: carrier.key,
      members: members.map(member => member.key),
      parts,
      marker: [...new Set(members.map(member => letters.get(nameOf(member.kind))!))].join('·'),
      tone: tone(carrier),
      rank: (parallel(carrier) ? 2 : 0) + (changed ? 1 : 0),
    })
  }
  const named = new Set(labels.flatMap(label => label.members.map(key => nameOf(edges.find(edge => edge.key === key)!.kind))))
  return {
    labels,
    merged,
    key: [...letters].filter(([name]) => named.has(name)).map(([name, letter]) => ({letter, name})),
  }
}

/** A short, distinct letter per kind name: its initial, or its first two letters where initials collide. */
function kindLetters(names: readonly string[]): Map<string, string> {
  const initial = (name: string) => name.slice(0, 1).toUpperCase()
  const counts = new Map<string, number>()
  for (const name of names) counts.set(initial(name), (counts.get(initial(name)) ?? 0) + 1)
  return new Map(
    names.map(name => {
      const letter = initial(name)
      return [name, counts.get(letter)! > 1 ? `${letter}${name.slice(1, 2)}` : letter] as const
    }),
  )
}

/** A box in layout units. */
export interface LabelBox {
  x: number
  y: number
  width: number
  height: number
}

/** A label placed on its route: as a pill, or as its fallback marker. */
export interface PlacedEdgeLabel {
  label: EdgeLabel
  shape: 'pill' | 'marker'
  box: LabelBox
  /** Where its text is centred: on its route. */
  centre: Point
}

/** A pill's size for its text: whole units, so its box's edges land on whole pixels at 1×. */
export function pillSize(label: Pick<EdgeLabel, 'parts'>): {width: number; height: number} {
  const {advance, inset, height} = edgeLabelMetrics
  return {width: Math.ceil(labelText(label).length * advance + 2 * inset), height}
}

/** A marker's size for its text. */
function markerSize(label: EdgeLabel): {width: number; height: number} {
  const {advance, marker} = edgeLabelMetrics
  return {width: Math.max(marker, Math.ceil(label.marker.length * advance + advance)), height: marker}
}

/** A straight stretch of a route: where it starts, which way it runs, and how long it is. */
interface Run {
  from: Point
  direction: Point
  length: number
}

/**
 * A route's straight runs, longest first: each cubic whose handles lie on its chord is straight, and consecutive ones
 * running the same way form one run.
 */
export function straightRuns(route: Spline): Run[] {
  const runs: Run[] = []
  const {straightTolerance, sameDirection} = edgeLabelMetrics
  for (let index = 0; index + 3 < route.length; index += 3) {
    const [p0, c1, c2, p1] = route.slice(index, index + 4) as [Point, Point, Point, Point]
    const length = Math.hypot(p1.x - p0.x, p1.y - p0.y)
    if (length < layoutEpsilon) continue
    const direction = {x: (p1.x - p0.x) / length, y: (p1.y - p0.y) / length}
    const offChord = (point: Point) => Math.abs((point.x - p0.x) * direction.y - (point.y - p0.y) * direction.x)
    if (offChord(c1) > straightTolerance || offChord(c2) > straightTolerance) continue
    const last = runs.at(-1)
    const end = last && {x: last.from.x + last.direction.x * last.length, y: last.from.y + last.direction.y * last.length}
    const continues =
      last &&
      end &&
      Math.hypot(end.x - p0.x, end.y - p0.y) < straightTolerance &&
      last.direction.x * direction.x + last.direction.y * direction.y > sameDirection
    if (continues) last.length += length
    else runs.push({from: p0, direction, length})
  }
  return runs.toSorted((a, b) => b.length - a.length)
}

/**
 * The centres a box may take on a route: on its straight runs, longest first, from each run's middle sliding outward,
 * keeping `edgeLabelMetrics.endClearance` from its ends.
 */
function centres(route: Spline, size: {width: number; height: number}): Point[] {
  const {endClearance, slide} = edgeLabelMetrics
  return straightRuns(route).flatMap(run => {
    const extent = Math.abs(run.direction.x) * size.width + Math.abs(run.direction.y) * size.height
    const play = (run.length - extent) / 2 - endClearance
    if (play < 0) return []
    const middle = run.length / 2
    const offsets = [0]
    for (let step = slide; step <= play; step += slide) offsets.push(step, -step)
    return offsets.map(offset => ({
      x: run.from.x + run.direction.x * (middle + offset),
      y: run.from.y + run.direction.y * (middle + offset),
    }))
  })
}

/** Whether two boxes come within `gap` of each other. */
function near(a: LabelBox, b: LabelBox, gap: number): boolean {
  return a.x < b.x + b.width + gap && b.x < a.x + a.width + gap && a.y < b.y + b.height + gap && b.y < a.y + a.height + gap
}

/** Whether a point lies inside a box. */
function inside(point: Point, box: LabelBox): boolean {
  return point.x > box.x && point.x < box.x + box.width && point.y > box.y && point.y < box.y + box.height
}

/** What `placeEdgeLabels` places: a label and the route of the relationship that carries it. */
export interface EdgeLabelRequest {
  label: EdgeLabel
  route: Spline
}

/**
 * Places each label on its route (the kit's edge label rule, design study). A label is a pill centred on its route's
 * longest straight run, sliding along it and then trying shorter runs, at the first place where it keeps
 * `edgeLabelMetrics.gap` from every card and every label already placed, preferring places where it covers no other
 * relationship's line. Labels are placed in rank order (`EdgeLabel.rank`), then by key, so a frame places them the same
 * way every time. A label with no such place is never shrunk: with `marker`, its one-letter marker is placed the same
 * way; with `tooltip`, or with no room for the marker either, it is left out (`hidden`), its relationship's tooltip
 * naming it.
 */
export function placeEdgeLabels(
  requests: readonly EdgeLabelRequest[],
  cards: readonly LabelBox[],
  /** Every drawn relationship's route, by key, to keep labels off other lines. */
  lines: ReadonlyMap<string, Spline>,
  fallback: EdgeLabelFallback,
): {placed: PlacedEdgeLabel[]; hidden: EdgeLabel[]} {
  const {gap, sampleSpacing} = edgeLabelMetrics
  const samples = [...lines].map(([key, route]) => ({key, points: sampleSpline(route, sampleSpacing)}))
  const placed: PlacedEdgeLabel[] = []
  const hidden: EdgeLabel[] = []
  const order = requests.toSorted((a, b) => b.label.rank - a.label.rank || a.label.key.localeCompare(b.label.key))
  const fits = (box: LabelBox) => !cards.some(card => near(box, card, gap)) && !placed.some(other => near(box, other.box, gap))
  const clearOf = (box: LabelBox, own: ReadonlySet<string>) =>
    !samples.some(line => !own.has(line.key) && line.points.some(point => inside(point, box)))
  const find = (request: EdgeLabelRequest, size: {width: number; height: number}) => {
    const own = new Set(request.label.members)
    const boxes = centres(request.route, size).map(centre => ({
      centre,
      box: {x: Math.round(centre.x - size.width / 2), y: Math.round(centre.y - size.height / 2), ...size},
    }))
    const fitting = boxes.filter(candidate => fits(candidate.box))
    return fitting.find(candidate => clearOf(candidate.box, own)) ?? fitting[0]
  }
  for (const request of order) {
    const pill = find(request, pillSize(request.label))
    if (pill) {
      placed.push({label: request.label, shape: 'pill', ...pill})
      continue
    }
    const marker = fallback === 'marker' ? find(request, markerSize(request.label)) : undefined
    if (marker) placed.push({label: request.label, shape: 'marker', ...marker})
    else hidden.push(request.label)
  }
  return {placed, hidden}
}

/** A relationship as a renderer with its own routes draws it, for `labelRoutes`. */
export interface RoutedEdge extends LabelledEdge {
  /** Its route as drawn (the shaft up to its arrowhead). */
  route: Spline
  /** The kinds of its relationship in each revision, to tell parallel pairs. */
  kinds: readonly string[]
}

/**
 * `edgeLabels` then `placeEdgeLabels` for a renderer that routes its own relationships (the dependency injection and
 * GitHub Actions renderers): the kinds it draws and the kinds joining each pair are read from `edges`. Parallel
 * relationships keep their own routes here (`each`), as such a renderer routes them.
 */
export function labelRoutes(
  edges: readonly RoutedEdge[],
  study: EdgeLabelStudy,
  cards: readonly LabelBox[],
  context: {comparing: boolean; kindsShown?: boolean; nameOf?: (kind: string) => string},
): {placed: PlacedEdgeLabel[]; hidden: EdgeLabel[]; key: EdgeLabelKey[]} {
  if (study.scope === 'off') return {placed: [], hidden: [], key: []}
  const pairs = new Map<string, Set<string>>()
  for (const edge of edges) {
    const pair = JSON.stringify([edge.fromId, edge.toId])
    pairs.set(pair, new Set([...(pairs.get(pair) ?? []), ...edge.kinds]))
  }
  const {labels, key} = edgeLabels(
    edges,
    {...study, parallel: 'each'},
    {
      comparing: context.comparing,
      kinds: new Set(edges.flatMap(edge => edge.kinds)).size,
      kindsShown: context.kindsShown ?? false,
      kindsBetween: (from, to) => pairs.get(JSON.stringify([from, to]))?.size ?? 0,
      ...(context.nameOf ? {nameOf: context.nameOf} : {}),
    },
  )
  const routes = new Map(edges.map(edge => [edge.key, edge.route]))
  const requests = labels.map(label => ({label, route: routes.get(label.key)!}))
  return {...placeEdgeLabels(requests, cards, routes, study.fallback), key}
}

/**
 * A route back from its path data, for a renderer that keeps only the path (`BoxEdge.d`): the chain `splinePath`
 * writes (`M` then `C`s); `undefined` for any other path.
 */
export function pathSpline(d: string): Spline | undefined {
  if (!/^\s*M[\d\s,.eE+-]+(?:C[\d\s,.eE+-]+)*$/u.test(d)) return undefined
  const numbers = (d.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/giu) ?? []).map(Number)
  const points: Point[] = []
  for (let index = 0; index + 1 < numbers.length; index += 2) points.push({x: numbers[index]!, y: numbers[index + 1]!})
  return points.length >= 4 && (points.length - 1) % 3 === 0 ? points : undefined
}
