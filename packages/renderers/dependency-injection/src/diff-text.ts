import {diffCardMetrics, wrapText} from '@githubnext/projections-renderer-kit'
import {fitRounding, headerLift} from './constants.js'
import {dependencyLines, facetLines} from './flow.js'
import {
  diLineHeight,
  diMetrics,
  kindBaseline,
  labelBaseline,
  lineRoom,
  monoAdvance,
  registrationWidth,
  sansAdvance,
  selfRegistered,
  textGap,
  type DiCardText,
  type DiCardTextInput,
  type DiSpan,
  type DiTextLine,
} from './geometry.js'

/*
 * Diff mode's card text, laid out whole on as many lines as it needs: long values wrap between their words and
 * separators (the kit's `wrapText`), never inside a word.
 */

/** How many characters `perChar` wide fit in `width`, at least one. */
export const charsIn = (width: number, perChar: number) => Math.max(1, Math.floor(width / perChar + fitRounding))

/** The width of spans of text, in card units. */
export const spansWidth = (spans: readonly DiSpan[]) =>
  spans.reduce((sum, span) => sum + span.text.length * (span.code ? monoAdvance : sansAdvance), 0)

/** A value that changed, on one line: the old one struck through, an arrow, then the new one. */
export const inlineChange = (before: string, after: string, code: boolean): DiSpan[] => [
  {text: before, code, tone: 'was'},
  {text: ' → ', code: false, tone: 'arrow'},
  {text: after, code, tone: 'now'},
]

/** The `wrap` key of a line of `changeLines`: the old value's lines share one, the new value's another. */
function changeGroup(key: string, lines: readonly DiSpan[][], spans: readonly DiSpan[]): string | undefined {
  const side = (line: readonly DiSpan[]) => (line.at(-1)?.tone === 'was' ? 'was' : 'now')
  return lines.filter(line => side(line) === side(spans)).length > 1 ? `${key}-${side(spans)}` : undefined
}

/** A change too long for one line: the old value's lines, then the new value's after an arrow (the kit's diff cards). */
function changeLines(before: string, after: string, code: boolean): DiSpan[][] {
  const chars = charsIn(lineRoom, code ? monoAdvance : sansAdvance)
  const beside = wrapText(`→ ${after}`, chars)
  // A new value whose first word doesn't fit beside the arrow starts on the line after it.
  const now = beside[0] === '→ ' ? ['→ ', ...wrapText(after, chars)] : beside
  return [
    ...wrapText(before, chars).map((text): DiSpan[] => [{text, code, tone: 'was'}]),
    ...now.map((text, index): DiSpan[] =>
      index === 0
        ? (
            [
              {text: '→ ', code: false, tone: 'arrow'},
              {text: text.slice(2), code, tone: 'now'},
            ] satisfies DiSpan[]
          ).filter(span => span.text)
        : [{text, code, tone: 'now'}],
    ),
  ]
}

/**
 * A diff card's text, whole, in a kit graph card's places (see the kit's `diffCardText`): the kind line (the contract,
 * or `Self-registered`) with the lifetime at its right, which shows both values when it changed, then the
 * implementation (struck through, then the new one, when it changed) with the key or note at its right. Text that
 * doesn't fit beside other text takes lines of its own, and long names wrap. Below come the other changed facets and
 * the links the unit gained and lost; the card grows to hold them, above its status footer. Text that fits keeps the
 * transition card's exact places.
 */
export function diCardText(input: DiCardTextInput): DiCardText {
  const lines: DiTextLine[] = []
  let y = kindBaseline - diLineHeight
  const next = (gap = 0) => (y += diLineHeight + gap)
  const push = (role: DiTextLine['role'], spans: DiSpan[], anchor: DiTextLine['anchor'] = 'start', at = next(), wrap?: string) =>
    lines.push({role, anchor, y: at, spans, ...(wrap ? {wrap} : {})})
  // The `wrap` key of a value's lines: only a value on more than one line has one.
  const group = (key: string, count: number) => (count > 1 ? key : undefined)

  // The kind line, with the lifetime at its right when it fits there.
  const contract = input.contract !== undefined
  const kind = wrapText(input.contract ?? selfRegistered, charsIn(lineRoom, contract ? monoAdvance : sansAdvance))
  for (const text of kind) push(contract ? 'contract' : 'self', [{text, code: contract}], 'start', next(), group('kind', kind.length))
  const {before, after, code} = input.lifetime
  const changed = before !== undefined && before !== after
  const lifetime = changed ? inlineChange(before, after, code) : [{text: after, code}]
  const lifetimeWidth = spansWidth(lifetime)
  const beside = spansWidth([{text: kind.at(-1)!, code: contract}]) + textGap + lifetimeWidth <= lineRoom
  const kindEnd = y
  if (beside) push('lifetime', lifetime, 'end', y)
  else if (changed && lifetimeWidth <= lineRoom) push('lifetime', lifetime)
  else if (changed) {
    const changes = changeLines(before, after, code)
    for (const spans of changes) push('lifetime', spans, 'start', next(), changeGroup('lifetime', changes, spans))
  } else {
    const values = wrapText(after, charsIn(lineRoom, code ? monoAdvance : sansAdvance))
    for (const text of values) push('lifetime', [{text, code}], 'start', next(), group('lifetime', values.length))
  }
  const split = y + (labelBaseline - kindBaseline) / 2 - headerLift
  const registration = beside
    ? {x: diMetrics.width - registrationWidth(lifetimeWidth), y: 0, width: registrationWidth(lifetimeWidth), height: split}
    : {x: 0, y: kindEnd + diLineHeight / 2 - headerLift, width: diMetrics.width, height: split - (kindEnd + diLineHeight / 2 - headerLift)}

  // The implementation, with the key or note at the right of its first line when it fits there.
  const chars = charsIn(lineRoom, monoAdvance)
  // A changed name shows the old one struck through above the new one, as the kit's diff cards do.
  const renamed = input.implementationBefore !== undefined && input.implementationBefore !== input.implementation
  const names: DiSpan[][] = [
    ...(renamed ? wrapText(input.implementationBefore!, chars).map((text): DiSpan[] => [{text, code: true, tone: 'was'}]) : []),
    ...wrapText(input.implementation, chars).map((text): DiSpan[] => [{text, code: true, ...(renamed ? {tone: 'now' as const} : {})}]),
  ]
  const nameGroup = (spans: DiSpan[]) =>
    group(`name-${spans[0]?.tone ?? ''}`, names.filter(other => other[0]?.tone === spans[0]?.tone).length)
  const note: DiSpan[] | undefined = input.note
    ? [...(input.note.prefix ? [{text: input.note.prefix, code: false}] : []), {text: input.note.text, code: input.note.code}]
    : undefined
  names.forEach((spans, index) => {
    push('implementation', spans, 'start', next(index === 0 ? diffCardMetrics.labelGap : 0), nameGroup(spans))
  })
  const firstName = lines.find(line => line.role === 'implementation')!
  if (note && names.length === 1 && spansWidth(firstName.spans) + textGap + spansWidth(note) <= lineRoom) {
    push('note', note, 'end', firstName.y)
  } else if (note) {
    // Under the name, wrapped: the prefix stays in words on the first line.
    const prefix = note[1] ? note[0]! : undefined
    const value = note.at(-1)!
    const noteLines = wrapText(`${prefix?.text ?? ''}${value.text}`, charsIn(lineRoom, value.code ? monoAdvance : sansAdvance))
    noteLines.forEach((text, index) => {
      push(
        'note',
        index === 0 && prefix && text.startsWith(prefix.text)
          ? [prefix, {text: text.slice(prefix.text.length), code: value.code}]
          : [{text, code: value.code}],
        'start',
        next(),
        group('note', noteLines.length),
      )
    })
  }

  // The other facets that changed, then the links the unit gained and lost.
  input.facets.forEach((facet, index) => {
    const flowed = facetLines(facet)
    flowed.forEach((pieces, line) => {
      push(
        'facet',
        pieces.map(piece => ({
          text: piece.text,
          code: facet.identifier && (piece.part === 'was' || piece.part === 'now'),
          ...(piece.part === 'key' ? {} : {tone: piece.part}),
        })),
        'start',
        next(index === 0 && line === 0 ? diffCardMetrics.fieldsGap : 0),
        group(`facet-${index}`, flowed.length),
      )
    })
  })
  const dependencies = dependencyLines(input.dependencies).map((pieces, index) => ({
    y: next(index === 0 ? diffCardMetrics.fieldsGap : 0),
    pieces,
  }))
  return {
    height: Math.max(diMetrics.height, y + diffCardMetrics.bottom + diMetrics.footer),
    lines,
    split,
    registration,
    markBottom: Math.max(...lines.filter(line => line.role === 'implementation').map(line => line.y)),
    dependencies,
  }
}
