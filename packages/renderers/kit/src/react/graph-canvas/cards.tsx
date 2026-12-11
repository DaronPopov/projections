// Parts of a drawn card: its kind line, boundary heading, status footer and diff lines.
import {
  changedValue,
  changedValueOf,
  contextAttribute,
  identifier,
  keyed,
  kindAttribute,
  kindNoteAttribute,
  wrapAttribute,
} from '@githubnext/projections-renderer-sdk/presentation'
import type {Entity} from '@githubnext/projections-schemas'
import type {TransitionNode} from '../../graph-transition.js'
import {entityKindLine, kindText, noteParts, type KindLineText} from '../../card-text.js'
import type {DiffCardText} from '../../diff-card/metrics.js'
import {crossfaded} from '@githubnext/projections-renderer-sdk/crossover'

export function displayed(node: TransitionNode): Entity {
  return crossfaded(node, node.local)!
}

/** Marks a card's kind label and the note after it for the renderer checks (see `kindAttribute`). */
const kindAttributes = {[kindAttribute]: ''} as const
const kindNoteAttributes = {[kindNoteAttribute]: ''} as const
/** A note that describes the view around the card rather than the card (see `KindLineText.context`). */
const contextNoteAttributes = {...kindNoteAttributes, [contextAttribute]: ''} as const

/**
 * A card's kind line: the renderer's (a resource type, say) or the entity kind, as it fits, then its note, whose first
 * `context` characters describe the view around the card (see `KindLineText.context`).
 */
export function KindLine(props: {kind: KindLineText; text: string; note: string; context: number; x: number; y: number}) {
  return (
    <text x={props.x} y={props.y} className="node-kind">
      <tspan {...kindAttributes} {...(props.kind.identifier ? identifier : {})}>
        {props.text}
      </tspan>
      {keyed(noteParts(props.note ? ` · ${props.note}` : '', props.context && props.context + 3), part => String(part.context)).map(
        ([key, part]) => (
          <tspan key={key} {...(part.context ? contextNoteAttributes : kindNoteAttributes)}>
            {part.text}
          </tspan>
        ),
      )}
    </text>
  )
}

/** A boundary's heading prefix: `module: ` by default, or the renderer's kind line. */
export function groupHeading(given: KindLineText | undefined, fallback: string, whole = false) {
  const fromEntity = entityKindLine(fallback)
  if (!given && !fromEntity.identifier) return `${fromEntity.text}: `
  const kind = given ?? fromEntity
  return (
    <>
      <tspan className="node-kind" {...kindAttributes} {...(kind.identifier ? identifier : {})}>
        {whole ? kind.text : kindText(kind.text)}
      </tspan>{' '}
    </>
  )
}

/**
 * A diff card's text, laid out whole by `diffCardText`: each line in its own style, values struck or added. A line
 * holding only a note that describes the view around the card is marked as context whole, its paint with it.
 */
export function DiffCardLines({card, top, left}: {card: DiffCardText; top: number; left: number}) {
  const tones = {was: 'pk-svg-was', now: 'pk-svg-now', arrow: 'pk-svg-arrow', note: 'node-note'} as const
  // A code run is marked as code itself: a tone sets its own font (a note's is sans), and a line in sans doesn't give it.
  return (
    <g className="node-text">
      {keyed(card.lines, line => line.spans.map(span => span.text).join('')).map(([key, line]) => (
        <text
          key={key}
          x={left + line.x}
          y={top + line.y}
          className={`${line.className} pk-diff-text`}
          {...(line.anchor ? {textAnchor: line.anchor} : {})}
          {...(line.identifier ? identifier : {})}
          {...(line.wrap ? {[wrapAttribute]: line.wrap} : {})}
          {...(line.spans.every(span => span.context) ? {[contextAttribute]: ''} : {})}
        >
          {keyed(line.spans, span => `${span.tone ?? ''}:${span.text}`).map(([at, span]) =>
            span.tone ? (
              <tspan
                key={at}
                className={tones[span.tone]}
                {...(span.tone === 'note' && line.className === 'node-kind'
                  ? span.context
                    ? contextNoteAttributes
                    : kindNoteAttributes
                  : {})}
                {...(span.tone === 'was' || span.tone === 'now' ? (line.of ? changedValueOf(line.of) : changedValue) : {})}
                {...(span.font === 'code' ? identifier : {})}
              >
                {span.text}
              </tspan>
            ) : (
              <tspan
                key={at}
                {...(line.className === 'node-kind' ? kindAttributes : {})}
                {...(span.font === 'code' && !line.identifier ? identifier : {})}
              >
                {span.text}
              </tspan>
            ),
          )}
        </text>
      ))}
    </g>
  )
}
