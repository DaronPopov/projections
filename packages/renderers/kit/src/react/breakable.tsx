import {keyed} from '@githubnext/projections-renderer-sdk/presentation'
import {Children, Fragment, isValidElement, type ReactNode} from 'react'
import {joinedRuns} from '../separator-runs.js'
import {isOpaqueHash, textBreaks, textSegments} from '../wrap.js'
import {longSegment} from '../constants.js'

/**
 * Where a line may break: a zero-width space the stylesheet draws (`pk-wbr`). Unlike `<wbr>`, which Chromium breaks at
 * even under `white-space: nowrap`, it breaks only where the text may wrap, and it adds nothing to the text's content.
 */
function Break() {
  return <span className="pk-wbr" />
}

/**
 * A segment as it is, with each run of separators in it (`--`, `::`) set whole (`pk-joined`, `joinedRuns`): the
 * browser's own line breaking would otherwise break inside some, between the hyphens of `--body-file`.
 */
function Segment({segment}: {segment: string}) {
  const parts = joinedRuns(segment)
  if (!parts.some(part => part.joined)) return segment
  return keyed(parts, part => part.text).map(([key, part]) =>
    part.joined ? (
      <span key={key} className="pk-joined">
        {part.text}
      </span>
    ) : (
      <Fragment key={key}>{part.text}</Fragment>
    ),
  )
}

/**
 * A segment too long for a narrow line, set whole and cut there with an ellipsis (`pk-unbreakable`, on the text's
 * baseline: its text in a box that clips, in an inline flex box that takes the text's baseline). Its spaces and
 * line breaks stay outside it, so text that keeps them (`white-space: pre-wrap`) still breaks its lines there.
 */
function Unbreakable({
  segment,
  title,
  suffix,
  suffixLength = 0,
}: {
  segment: string
  title: string
  suffix?: ReactNode
  suffixLength?: number | undefined
}) {
  const word = segment.trim()
  const start = segment.indexOf(word)
  // A hash is whole on its line, or cut at a stable length where no line holds it (`pk-hash`, the hash rule).
  // What follows it in its box (a list's separator) has room beside it, cut or whole.
  const length: Record<string, string> = {'--pk-hash-length': `${word.length}ch`, '--pk-hash-suffix': `${suffixLength}ch`}
  const hash = isOpaqueHash(word) ? {className: 'pk-unbreakable pk-hash', style: length} : {className: 'pk-unbreakable'}
  return (
    <>
      {segment.slice(0, start)}
      <span {...hash} title={title}>
        <span className="pk-unbreakable-text">{word}</span>
        {suffix}
      </span>
      {segment.slice(start + word.length)}
    </>
  )
}

/** Text ending where a line may break after it: in a space or one of `, . _ / - :`. */
const endsInBreak = /[_./\-,:\s]$/u

/**
 * Text ending in a line break and any spaces after it, which needs no break opportunity drawn after it: a line may
 * break there already, and CSS removes a collapsible line break next to a zero-width space (`pk-wbr`), so the words on
 * either side would run together.
 */
function endsInLineBreak(text: string): boolean {
  // The white space it ends in, found in linear time rather than by a backtracking pattern.
  const trailing = text.slice(text.trimEnd().length)
  return trailing.includes('\n') || trailing.includes('\r')
}

/**
 * Whether a line may break right after `text`: with `next`, the text that follows it in the same value, where
 * `textBreaks` breaks between the two (so `fn(a_` then `)` doesn't); without it, wherever `text` ends in a space or
 * separator.
 */
function breaksAfter(text: string, next: string | undefined): boolean {
  if (next === undefined) return endsInBreak.test(text)
  return next !== '' && textBreaks(`${text}${next.slice(0, 2)}`).includes(text.length)
}

/**
 * Data text (an identifier, a path, a value) that wraps in HTML only where the kit's `wrapText` breaks it: a break
 * opportunity (`pk-wbr`) after each space or `, . _ / - :` and before a capital inside a camelCase name or a bracket opening arguments, an index or a generic (`textSegments`), and nowhere inside a
 * word. Its element (`pk-breakable`) turns off breaking anywhere else, and a long segment is set whole
 * (`pk-unbreakable`): where a line is too narrow for it, it ends in an ellipsis and its title has the whole text (`title`,
 * the value `text` was cut from where it is a cut, so it never hides that value's own tooltip behind the cut). Text
 * that is one run of a longer value (a changed run of a signature) ends in a break opportunity when the value may
 * break after it: pass the text that follows it in `next` (or the rest of the value from there), so the break follows
 * the same rules across runs. A `suffix` (a list's separator) stays on its last line, inside its last segment, which is
 * set whole and cut short where the line is too narrow for both; pass the characters it draws in `suffixLength`, which
 * a hash set whole keeps room for beside it (`pk-hash`). A line
 * break is its own break opportunity, with none drawn after it (`endsInLineBreak`), so it reads as a space where text
 * collapses white space and still ends the line where text keeps it.
 * A `title` names what the text stands for when it shows less (a name without the prefix its list shows once): a long
 * segment's title has it rather than the text, so hovering it says what hovering what holds it says.
 */
export function BreakableText({
  text,
  next,
  suffix,
  suffixLength,
  title = text,
}: {
  text: string
  next?: string | undefined
  suffix?: ReactNode
  /** How many characters `suffix` draws: a component such as a list's separator has no text of its own to count. */
  suffixLength?: number | undefined
  /** The whole text a long segment's tooltip shows: `text` itself, or the value it was cut from. */
  title?: string | undefined
}) {
  const segments = textSegments(text)
  const trailing = breaksAfter(text, next) && !endsInLineBreak(text) ? <Break /> : null
  if (!text) return suffix === undefined ? text : <span className="pk-breakable">{suffix}</span>
  // What follows the text and stays on its last line, such as a list's separator: inside its last segment, set whole
  // whatever its length, so that segment, cut short where the line is too narrow for both, leaves it room (a short
  // word and its comma in a narrow column would otherwise run past its edge); else straight after the text.
  const last = segments.at(-1) ?? ''
  const inside = suffix !== undefined && last.trim() !== '' && last.trimEnd() === last
  const whole = (segment: string, index: number) => segment.trim().length >= longSegment || (inside && index === segments.length - 1)
  if (segments.length <= 1 && !whole(text, 0)) {
    // Still in its element: the text around it may allow breaking anywhere (`overflow-wrap: anywhere`).
    return (
      <span className="pk-breakable">
        <Segment segment={text} />
        {suffix}
        {trailing}
      </span>
    )
  }
  const draw = (segment: string, index: number) =>
    whole(segment, index) ? (
      <Unbreakable segment={segment} title={title} {...(inside && index === segments.length - 1 ? {suffix, suffixLength} : {})} />
    ) : (
      <Segment segment={segment} />
    )
  const breakBefore = (index: number) => index > 0 && !endsInLineBreak(segments[index - 1] ?? '') && <Break />
  return (
    <span className="pk-breakable">
      {keyed(tokensOf(segments), token => token.segments.join('')).map(([key, {first, segments: parts, after}]) =>
        parts.length > 1 ? (
          // A token of several segments in text of several tokens moves to the next line whole (`pk-token`), breaking
          // inside only where it alone is longer than a line: the token rule (`betweenTokens`).
          <Fragment key={key}>
            {breakBefore(first)}
            <span className="pk-token">
              {keyed(parts, segment => segment).map(([part, segment], offset) => (
                <Fragment key={part}>
                  {offset > 0 && breakBefore(first + offset)}
                  {draw(segment, first + offset)}
                </Fragment>
              ))}
            </span>
            {after}
          </Fragment>
        ) : (
          <Fragment key={key}>
            {breakBefore(first)}
            {draw(`${parts[0] ?? ''}${after}`, first)}
          </Fragment>
        ),
      )}
      {!inside && suffix}
      {trailing}
    </span>
  )
}

/** A token of data text: its segments, the index of its first, and the white space after it. */
interface Token {
  first: number
  segments: string[]
  after: string
}

/**
 * Segments (`textSegments`) as the tokens of text that has several: each token's segments, the index of its first,
 * and the white space after it, held outside it. Text of one token is one token of one segment each, drawn as before.
 */
function tokensOf(segments: readonly string[]): Token[] {
  const tokens: Token[] = []
  let current: Token | undefined
  segments.forEach((segment, index) => {
    current ??= {first: index, segments: [], after: ''}
    const kept = segment.trimEnd()
    current.segments.push(kept)
    // White space ends a token: held outside it, where the line may break.
    if (kept !== segment) {
      current.after = segment.slice(kept.length)
      tokens.push(current)
      current = undefined
    }
  })
  if (current) tokens.push(current)
  // One token, or a token that is only white space: nothing kept whole apart from anything else.
  if (tokens.length <= 1 || tokens.some(token => token.segments.join('') === '')) {
    return segments.map((segment, index) => ({first: index, segments: [segment], after: ''}))
  }
  return tokens
}

/** What `breakable` passes on to `BreakableText`: a suffix and its length, and the whole text a cut value stands for. */
export interface BreakableOptions {
  suffix?: ReactNode
  suffixLength?: number | undefined
  title?: string | undefined
}

/** A value as data text: a string wraps only between its words (`BreakableText`); anything else is drawn as it is. */
export function breakable(value: ReactNode, options: BreakableOptions = {}): ReactNode {
  if (typeof value !== 'string') return value
  return <BreakableText text={value} {...options} />
}

/** Children as React lays them out: an array, a fragment's children spread in place, or one child. */
function flatChildren(children: ReactNode): ReactNode[] {
  return Children.toArray(children).flatMap(child =>
    isValidElement<{children?: ReactNode}>(child) && child.type === Fragment ? flatChildren(child.props.children) : [child],
  )
}

/**
 * Each run of text in `children` (strings and numbers next to each other, at the top level or in a fragment there)
 * as one piece of data text (`breakable`), so a line breaks between two of them only where it would in their joined
 * text (`{'-'}{'-body-file'}` stays whole); elements are drawn as they are.
 */
function breakableStrings(children: ReactNode): ReactNode {
  if (typeof children === 'string') return breakable(children)
  const runs: ReactNode[] = []
  let text = ''
  const flush = () => {
    if (text) runs.push(<BreakableText key={`text:${runs.length}`} text={text} />)
    text = ''
  }
  for (const child of flatChildren(children)) {
    if (typeof child === 'string' || typeof child === 'number') {
      text += String(child)
      continue
    }
    flush()
    runs.push(child)
  }
  flush()
  return runs
}

/**
 * Content in a component's font (`font`): set as code, each run of text in it (strings and numbers, at its top level or
 * in a fragment there, `breakableStrings`) is data text that wraps only between its words, as an `Identifier` among it does, so the text around an
 * identifier never breaks inside a word where its box allows breaking anywhere. Elements are drawn as they are, and so
 * is content in words.
 */
export function inFont(children: ReactNode, font: 'text' | 'code'): ReactNode {
  return font === 'code' ? breakableStrings(children) : children
}
