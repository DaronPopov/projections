// An object type's members, from its text as an extractor writes it (`{ a?: A; b(): B }`), so a changed object type
// can be told apart property by property.

import {objectPairBudget} from './constants.js'

/** A member's name: after an optional `readonly`, an index signature's brackets or the word before `:`, `?`, `(` or `<`. */
const memberName = /^(?:readonly\s+)?(\[[^\]]*\]|[^\s:?(<]+)/u

/** Whether a character closes a bracket: `)`, `]`, `}`, or a `>` that isn't an arrow's (`=>`). */
const closes = (character: string, previous: string | undefined) => ')]}'.includes(character) || (character === '>' && previous !== '=')

/**
 * The members of an object type's text (`{ a?: A; b(): B }`), each by its name (`a`, `b`, `[ SIGNAL ]`), in order; an
 * overloaded method's members joined. Nothing for text that isn't one object type.
 */
export function objectMembers(text: string): Map<string, string> | undefined {
  const whole = text.trim()
  if (!whole.startsWith('{') || !whole.endsWith('}')) return undefined
  const members = new Map<string, string>()
  const ends: number[] = []
  let depth = 0,
    quoted: string | undefined,
    escaped = false
  for (const [index, character] of whole.split('').entries()) {
    if (quoted !== undefined) {
      if (escaped) escaped = false
      else if (character === '\\') escaped = true
      else if (character === quoted) quoted = undefined
    } else if (`"'\``.includes(character)) quoted = character
    else if ('([{<'.includes(character)) depth++
    else if (closes(character, whole[index - 1])) {
      depth--
      // The outer braces close before the end: the text is more than one object type (`{ a: A } & B`).
      if (depth === 0 && index < whole.length - 1) return undefined
    } else if ((character === ';' || character === ',') && depth === 1) ends.push(index)
  }
  if (depth !== 0) return undefined
  let from = 1
  for (const end of [...ends, whole.length - 1]) {
    const member = whole.slice(from, end).trim()
    from = end + 1
    if (!member) continue
    const name = memberName.exec(member)?.[1]
    if (name === undefined) return undefined
    const known = members.get(name)
    members.set(name, known === undefined ? member : `${known}; ${member}`)
  }
  return members
}

/** How many members two object types share exactly, by name and text: how alike they are. */
function sharedMembers(a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>): number {
  return [...a].filter(([name, text]) => b.get(name) === text).length
}

/**
 * Object types one revision of a union lost matched to those the other gained, each the same member changed: the most
 * alike pairs first (a discriminant such as `kind: "a"` that both keep anchors its pair), never by position, since
 * extractors sort members by their text and a changed property can reorder them. A pair shares at least one member
 * exactly; an object type that shares none with any other stays a member lost or gained whole, as every one does past
 * `objectPairBudget` pairs, so a large generated union never stalls the render.
 */
export function pairObjects<T extends {members: ReadonlyMap<string, string>}>(removed: readonly T[], added: readonly T[]): [T, T][] {
  if (removed.length * added.length > objectPairBudget) return []
  const candidates = removed
    .flatMap((a, from) => added.map((b, to) => ({from, to, score: sharedMembers(a.members, b.members)})))
    .filter(candidate => candidate.score > 0)
    .toSorted((x, y) => y.score - x.score || x.from - y.from || x.to - y.to)
  const [usedBefore, usedAfter] = [new Set<number>(), new Set<number>()]
  const pairs: [T, T][] = []
  for (const {from, to} of candidates) {
    const [a, b] = [removed[from], added[to]]
    if (usedBefore.has(from) || usedAfter.has(to) || !a || !b) continue
    usedBefore.add(from)
    usedAfter.add(to)
    pairs.push([a, b])
  }
  return pairs
}
