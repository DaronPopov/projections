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
  /** The drawn relationship that carries it, and draws the others' route: a changed one, if any. */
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
 * relationships one card has to another, of more than one kind, are drawn as one route (a changed one's, else the
 * first's), whose one label
 * names each kind once (`references · waits for`), each in its relationship's tone. A pair a kind of which no declared
 * vocabulary names (`declaredKindLabels`) carries no label and keeps a route each, as a pair with nothing to say.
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
    // A changed relationship carries the pair, so the one route shows that something between them changed.
    const carrier = members.find(member => changeTones.has(member.change)) ?? members[0]
    const named = members.map(member => ({member, text: context.kindLabel(member.kind)}))
    if (!carrier || named.some(({text}) => text === undefined)) continue
    const others = members.filter(member => member !== carrier)
    for (const other of others) merged.add(other.key)
    // Each kind once, in the tone of its first relationship (a rewired one draws twice).
    const kinds = new Map<string, EdgeLabelPart>()
    for (const {member, text} of named) if (text !== undefined && !kinds.has(text)) kinds.set(text, {text, tone: tone(member)})
    labels.push({
      key: carrier.key,
      members: [carrier, ...others].map(member => member.key),
      parts: [...kinds.values()].flatMap((part, index) => (index ? [separator, part] : [part])),
    })
  }
  return {labels, merged}
}
