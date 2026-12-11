// Edge labels (#739): which relationships carry a label, and what it says. Most carry none: a label names the kinds of
// the relationships between two cards only where their arrows alone would leave which is which ambiguous.
import {relationshipKindLabel} from '@githubnext/projections-schemas'
import {ambiguousKinds} from '../constants.js'

/**
 * The edge label rule: two cards' relationships are labelled only when relationships of more than one kind join them
 * one way (an Aspire front end that both references and waits for its API), as drawn: in the diff, in either
 * revision; animated, while both are drawn. Their arrows alone would say nothing of which is which; every other
 * relationship's kind is implied by the drawing (its cards, its color, the one kind the drawing has), so it carries no
 * label.
 */
export function kindsAmbiguous(kindsBetween: number): boolean {
  return kindsBetween >= ambiguousKinds
}

/**
 * A relationship kind's label as the vocabularies a comparison's extractions declare name it (`relationshipKinds` of
 * `vocabularies` in `@githubnext/projections-schemas`), in plain words (`waits for`); `undefined` when none does. Never
 * words made from the kind's identifier.
 */
export function declaredKindLabels(model: {
  before?: {vocabularies?: readonly string[] | undefined} | undefined
  after?: {vocabularies?: readonly string[] | undefined} | undefined
}): (kind: string) => string | undefined {
  const declared = [...new Set([...(model.after?.vocabularies ?? []), ...(model.before?.vocabularies ?? [])])]
  return kind => relationshipKindLabel(declared, kind)
}

/** A stretch of a label's text in one tone: muted, or, in a comparison, its relationship's change hue. */
export type EdgeLabelTone = 'muted' | 'added' | 'removed' | 'modified'

/** A run of a label's text: one kind's label, or the separator between two. */
export interface EdgeLabelPart {
  text: string
  tone: EdgeLabelTone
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
}

/** What `edgeLabels` knows of the drawing. */
export interface EdgeLabelContext {
  /** Whether the diff is drawn: only then does a kind's label take its relationship's change hue. */
  comparing: boolean
  /** How many kinds join two cards one way, as drawn. */
  kindsBetween: (fromId: string, toId: string) => number
  /** A kind's declared label (`declaredKindLabels`). */
  kindLabel: (kind: string) => string | undefined
}

/** A label: the relationships it names, drawn as one, and its text. */
export interface EdgeLabel {
  /** The drawn relationship that carries it, and draws the others' route. */
  key: string
  /** Every relationship it names, the carrier first. */
  members: string[]
  parts: EdgeLabelPart[]
}

const separator: EdgeLabelPart = {text: ' · ', tone: 'muted'}
const changeTones: ReadonlyMap<string, EdgeLabelTone> = new Map([
  ['added', 'added'],
  ['removed', 'removed'],
  ['modified', 'modified'],
])

/** A label's text as one string, as its tooltip and its width read it. */
export function labelText(label: Pick<EdgeLabel, 'parts'>): string {
  return label.parts.map(part => part.text).join('')
}

/**
 * The labels a drawing's relationships carry (`kindsAmbiguous`), and the relationships drawn by another's route: the
 * relationships one card has to another, of more than one kind, that changed alike (all added, say, or all unchanged)
 * are drawn as one route, the first's, whose one label names each kind once (`references · waits for`), in their
 * change's tone. Those that changed differently keep a route each, each labelled with its own kinds, so an unchanged
 * reference never looks removed beside a removed wait. A pair a kind of which no declared vocabulary names
 * (`declaredKindLabels`) carries no label and keeps a route each, as a pair with nothing to say.
 */
export function edgeLabels(edges: readonly LabelledEdge[], context: EdgeLabelContext): {labels: EdgeLabel[]; merged: ReadonlySet<string>} {
  const pairs = new Map<string, LabelledEdge[]>()
  for (const edge of edges) {
    if (!kindsAmbiguous(context.kindsBetween(edge.fromId, edge.toId))) continue
    const pair = JSON.stringify([edge.fromId, edge.toId])
    pairs.set(pair, [...(pairs.get(pair) ?? []), edge])
  }
  const tone = (edge: LabelledEdge): EdgeLabelTone => (context.comparing ? (changeTones.get(edge.change) ?? 'muted') : 'muted')
  const labels: EdgeLabel[] = []
  const merged = new Set<string>()
  for (const members of pairs.values()) {
    if (members.some(member => context.kindLabel(member.kind) === undefined)) continue
    const alike = new Map<string, LabelledEdge[]>()
    for (const member of members) alike.set(member.change, [...(alike.get(member.change) ?? []), member])
    for (const [carrier, ...others] of alike.values()) {
      if (!carrier) continue
      for (const other of others) merged.add(other.key)
      // Each kind once (a relationship drawn twice, or two of one kind, names it once).
      const kinds = [...new Set([carrier, ...others].map(member => context.kindLabel(member.kind) ?? ''))]
      labels.push({
        key: carrier.key,
        members: [carrier, ...others].map(member => member.key),
        parts: kinds.flatMap((text, index) => {
          const part: EdgeLabelPart = {text, tone: tone(carrier)}
          return index ? [separator, part] : [part]
        }),
      })
    }
  }
  return {labels, merged}
}
