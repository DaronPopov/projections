// An object type's members, from its text as an extractor writes it (`{ a?: A; b(): B }`), so a changed object type
// can be told apart property by property.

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
