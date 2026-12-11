// Edge labels (design study, #739): which relationships carry a label, what it says, and where on its route it sits.
import type {FieldLine} from '../diff/lines.js'
import {edgeLabelMetrics} from '../constants.js'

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
  /**
   * Vocabularies the drawing's extractions declare, for the study's pages (an extraction's own `vocabularies` declare
   * them otherwise): their kinds' declared labels name relationships (`GraphCanvasProps.relationshipKindLabel`).
   */
  vocabularies?: readonly string[]
}

/** A relationship kind as a label names it: a vocabulary's declared label, in monospace when it is code. */
export interface KindLabel {
  text: string
  /** Drawn in monospace, as code (an API's name such as `WithReference`). */
  code?: true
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
  /** Code, in monospace: a kind's declared label that names an API (`KindLabel.code`). */
  code?: true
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
  /**
   * A kind's declared label (a vocabulary's `relationshipKindLabels`), used before `nameOf`: the vocabulary's own term,
   * never text derived from the kind's identifier.
   */
  kindLabel?: (kind: string) => KindLabel | undefined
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
const changeTones: ReadonlyMap<string, EdgeLabelTone> = new Map([
  ['added', 'added'],
  ['removed', 'removed'],
  ['modified', 'modified'],
])

/** A change's tone: its hue when it is one of the three change hues, else muted. */
function toneOf(change: string): EdgeLabelTone {
  return changeTones.get(change) ?? 'muted'
}

/** One changed field as text: `+ key: new`, `− key: old`, or `key: ` then the old value struck, `→` and the new one. */
function fieldParts(line: FieldLine, labelOf: (kind: string) => KindLabel): EdgeLabelPart[] {
  if (line.summary) return [{text: line.key, tone: 'modified'}]
  if (line.key === 'kind' && line.before !== undefined && line.after !== undefined) {
    return [
      {...labelOf(line.before), tone: 'removed', struck: true},
      {text: ' → ', tone: 'muted'},
      {...labelOf(line.after), tone: 'added'},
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
  let room: number = edgeLabelMetrics.maxCharacters
  for (const part of parts) {
    if (part.text.length <= room) {
      result.push(part)
      room -= part.text.length
      continue
    }
    // The rest of the room, less the ellipsis's.
    if (room > 0) result.push({...part, text: `${part.text.slice(0, room - 1)}…`})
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
  const labelOf = (kind: string): KindLabel => context.kindLabel?.(kind) ?? {text: nameOf(kind)}
  const kindParts = (kind: string, tone: EdgeLabelTone, sign = ''): EdgeLabelPart[] => [
    ...(sign ? [{text: `${sign} `, tone}] : []),
    {...labelOf(kind), tone},
  ]
  const parallel = (edge: LabelledEdge) => context.kindsBetween(edge.fromId, edge.toId) > 1
  const kindNamed = (edge: LabelledEdge) => parallel(edge) || (study.scope !== 'minimal' && context.kinds > 1 && !context.kindsShown)
  const tellsChange = (edge: LabelledEdge) => study.scope === 'comparisons' && context.comparing && changeTones.has(edge.change)
  const tone = (edge: LabelledEdge) => (context.comparing ? toneOf(edge.change) : 'muted')
  const changesOf = (edge: LabelledEdge) =>
    tellsChange(edge) && edge.change === 'modified' ? (edge.fields ?? []).map(line => fieldParts(line, labelOf)) : []
  const partsOf = (edge: LabelledEdge): EdgeLabelPart[] => {
    if (tellsChange(edge) && edge.change === 'added') return kindParts(edge.kind, 'added', '+')
    if (tellsChange(edge) && edge.change === 'removed') return kindParts(edge.kind, 'removed', '−')
    const own = kindNamed(edge) ? kindParts(edge.kind, tone(edge)) : []
    return joined([own, ...changesOf(edge)])
  }
  // Relationships drawn as one whose fields changed alike say so once, after their kinds (`references · waits for ·
  // + conditional: true`), rather than after the first kind as if it alone changed.
  const groupParts = (members: readonly LabelledEdge[]): EdgeLabelPart[] => {
    const [first] = members
    const shared = first ? changesOf(first) : []
    const text = JSON.stringify(shared)
    const alike =
      members.length > 1 &&
      shared.length > 0 &&
      members.every(member => member.change === 'modified' && JSON.stringify(changesOf(member)) === text)
    if (!alike) return joined(members.map(partsOf))
    return joined([...members.map(member => kindParts(member.kind, tone(member))), ...shared])
  }
  // With `one`, the relationships from one card to another, of more than one kind, share the first's route and label.
  const groups = new Map<string, LabelledEdge[]>()
  for (const edge of edges) {
    const pair = study.parallel === 'one' && parallel(edge) ? JSON.stringify([edge.fromId, edge.toId]) : edge.key
    groups.set(pair, [...(groups.get(pair) ?? []), edge])
  }
  const letters = kindLetters([...new Set(edges.map(edge => labelOf(edge.kind).text))])
  const labels: EdgeLabel[] = []
  const merged = new Set<string>()
  for (const members of groups.values()) {
    const [carrier] = members
    if (!carrier) continue
    for (const other of members.slice(1)) merged.add(other.key)
    const parts = cut(groupParts(members))
    if (!parts.length) continue
    const changed = members.some(member => tellsChange(member))
    labels.push({
      key: carrier.key,
      members: members.map(member => member.key),
      parts,
      marker: [...new Set(members.map(member => letters.get(labelOf(member.kind).text) ?? ''))].join('·'),
      tone: tone(carrier),
      rank: (parallel(carrier) ? 2 : 0) + (changed ? 1 : 0),
    })
  }
  const kindOf = new Map(edges.map(edge => [edge.key, labelOf(edge.kind).text]))
  const named = new Set(labels.flatMap(label => label.members.map(key => kindOf.get(key) ?? '')))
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
      return [name, (counts.get(letter) ?? 0) > 1 ? `${letter}${name.slice(1, 2)}` : letter] as const
    }),
  )
}
