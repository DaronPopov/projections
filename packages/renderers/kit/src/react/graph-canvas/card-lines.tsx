// A card's own text: its kind line with the detail at its right, then its label, each cut to fit.
import {identifier, keyed, labelRun, runsFormat, wrapAttribute, type LabelRun} from '@githubnext/projections-renderer-sdk/presentation'
import type {Entity} from '@githubnext/projections-schemas'
import type {TransitionNode} from '../../graph-transition.js'
import {
  cardTextMetrics,
  cardTextWidth,
  contextLength,
  cutText,
  detailText,
  entityKindLine,
  kindNote,
  kindText,
  labelRunLines,
  type KindLineText,
} from '../../card-text.js'
import {cardLabelRuns} from '../../label-runs.js'
import {cardIconRoom, hasIcon} from '../../card-icons.js'
import {KindLine} from './cards.js'
import type {Drawing} from './drawing.js'
import {relabelRise, minimumKind, minimumNote} from '../../constants.js'

/** The text of a label's lines, joined. */
const linesText = (lines: readonly (readonly LabelRun[])[]): string =>
  lines
    .flat()
    .map(run => run.text)
    .join('')

/** What comes between a kind line and its note (see `KindLine`). */
const noteSeparator = ' · '

export interface CardLinesLayout {
  entity: Entity
  fileNode: boolean
  /** The card's top, from its centre. */
  top: number
  textLeft: number
  textRight: number
  /** Where the kind line's text starts: `textLeft`, or after the card's icon (see `GraphCanvasProps.icon`). */
  kindLeft: number
  kindY: number
  labelY: number
  /** The label's font when it has one (an identifier's, or none for words) and its run marker; none when mixed. */
  labelFont: object
  /** Whether the label mixes code and text, so each run sets its own font (`LineRuns`). */
  mixed: boolean
  /** The label's runs on its lines (see `GraphCanvasProps.labelLines`), and each revision's, Before then After. */
  shown: LabelRun[][]
  labels: LabelRun[][][]
  /** The baseline of the label's last line, in the revision with the most. */
  labelBottom: number
  /** Each revision's detail, and as drawn. */
  details: (string | undefined)[]
  shownDetails: (string | undefined)[]
  kindLine: KindLineText
  kindShown: string
  note: string
  /** How many characters `note` starts with that describe the view around the card (see `KindLineText.context`). */
  noteContext: number
  /** Text cut short on the card, for its tooltip. */
  whole: string[]
}

/**
 * Where a card's text goes: between the card's insets (a file's after its icon), above the status footer it reserves
 * in a comparison, a kind line with the detail at its right, then the label. A diff card (`card`) has its own text.
 * `reserve` is room kept free at the right of the text.
 */
export function cardLinesLayout(node: TransitionNode, entity: Entity, drawing: Drawing, card: boolean, reserve = 0): CardLinesLayout {
  const {props, kindOf} = drawing
  const {textScale} = props
  const fileNode = entity.kind === 'file'
  const {width, height} = node
  const top = -height / 2
  const textLeft = -width / 2 + (fileNode ? cardTextMetrics.fileInset : cardTextMetrics.inset)
  // `reserve` keeps room at the right of the card's top line, for an expander.
  const textRight = width / 2 - cardTextMetrics.inset - reserve
  const kindLeft = textLeft + (!fileNode && hasIcon(node, props.icon) ? cardIconRoom : 0)
  const kindY = top + cardTextMetrics.firstBaseline
  const labelY = top + (fileNode ? cardTextMetrics.firstBaseline : cardTextMetrics.labelBaseline)
  const runsOf = cardLabelRuns(props)
  const mixed = runsFormat(runsOf(entity)) === 'mixed'
  const labelFont = runsFont(runsOf(entity))
  const details = [node.before, node.after].map(side => (side ? props.detail?.(side) : undefined))
  const shownDetails = details.map(text => (text ? detailText(text) : undefined))
  const kindLine = kindOf(entity) ?? entityKindLine(entity.kind)
  const fullNote = kindNote(kindOf(entity), entity.confidence === 'inferred')
  // The kind line never runs into the detail at its right: the detail keeps room for the kind's shortest form, the
  // kind takes what is left beside it, and the note the rest. The kind is the more important label: when it doesn't
  // fit, the note goes (to the tooltip) and the kind is cut at its end.
  const kindAdvance = cardTextWidth('x', kindLine.identifier ? 'mono' : 'prose', textScale)
  const shortestKind = Math.min(kindLine.text.length, minimumKind) * kindAdvance
  const room = textRight - kindLeft
  const detailRoom = Math.floor((room - shortestKind - cardTextMetrics.detailGap) / cardTextWidth('x', 'mono', textScale))
  const fileDetails = fileNode ? shownDetails : shownDetails.map(text => (text ? cutText(text, Math.max(1, detailRoom)) : undefined))
  const detailWidth = Math.max(0, ...fileDetails.map(text => (text ? cardTextWidth(text, 'mono', textScale) : 0)))
  const besideDetail = detailWidth ? cardTextMetrics.detailGap + detailWidth : 0
  const kindRoom = room - besideDetail
  const kindShown = kindText(kindLine.text, Math.max(minimumKind, Math.floor(kindRoom / kindAdvance)))
  const kindWhole = kindShown === kindLine.text
  const noteRoom =
    Math.floor((kindRoom - kindLine.text.length * kindAdvance) / cardTextWidth('x', 'prose', textScale)) - noteSeparator.length
  // A note about the view around the card (`KindLineText.context`) moves nothing else: where the whole note doesn't
  // fit, the rest (`Inferred`) is shown as it would be without it, and it is left out.
  const context = contextLength(kindLine)
  const rest = context ? fullNote.slice(context + noteSeparator.length) : fullNote
  const fitted = (text: string) => (text.length <= noteRoom ? text : noteRoom >= minimumNote ? cutText(text, noteRoom) : '')
  const note = !kindWhole ? '' : fullNote.length <= noteRoom ? fullNote : fitted(rest || fullNote)
  const noteContext = note === fullNote ? context : rest ? 0 : note.length
  // Text longer than the card holds ends in an ellipsis, and the card's tooltip has it whole. A file has no kind line,
  // so its detail sits at the right of its path, which leaves it room.
  const besideLabel = fileNode && detailWidth ? cardTextMetrics.detailGap + detailWidth : 0
  const labelRoom = textRight - textLeft - besideLabel
  const lineLimit = fileNode ? 1 : props.labelLines
  const shown = labelRunLines(runsOf(entity), labelRoom, lineLimit, textScale)
  const labels = [node.before, node.after].map(side => (side ? labelRunLines(runsOf(side), labelRoom, lineLimit, textScale) : shown))
  const labelBottom = labelY + (Math.max(...labels.map(lines => lines.length)) - 1) * cardTextMetrics.labelLine
  const cutDetails = details.filter((text, index) => text !== undefined && fileDetails[index] !== shownDetails[index])
  const whole = [
    !card && !fileNode && kindShown !== kindLine.text ? kindLine.text : undefined,
    // The note about the view stays out of the tooltip; the rest, cut short, is in it whole.
    !card && !fileNode && rest && note !== fullNote && note !== rest ? rest : undefined,
    ...(card ? [] : [...new Set(cutDetails)]),
    !card && linesText(shown) !== entity.label ? entity.label : undefined,
  ].filter(Boolean) as string[]
  return {
    entity,
    fileNode,
    top,
    textLeft,
    textRight,
    kindLeft,
    kindY,
    labelY,
    labelFont,
    mixed,
    shown,
    labels,
    labelBottom,
    details,
    shownDetails: fileDetails,
    kindLine,
    kindShown,
    note,
    noteContext,
    whole,
  }
}

export function CardLines({node, text}: {node: TransitionNode; text: CardLinesLayout}) {
  const {fileNode, textLeft, kindLeft, kindY, labelY, labelFont, mixed, shown, labels, kindLine, kindShown, note, noteContext} = text
  const relabeled = node.before && node.after && node.before.label !== node.after.label
  return (
    <>
      {!fileNode && <KindLine kind={kindLine} text={kindShown} note={note} context={noteContext} x={kindLeft} y={kindY} />}
      <CardDetail node={node} text={text} />
      {relabeled ? (
        // The old name rises out as the new one rises in.
        (['before', 'after'] as const).map((side, index) => (
          <text
            key={side}
            x={textLeft}
            y={labelY + (index ? relabelRise : 0) - relabelRise * node.local}
            {...labelFont}
            className={`node-label${fileNode ? ' file-path' : ''}`}
            opacity={index ? node.local : 1 - node.local}
          >
            <LabelLines lines={labels[index] ?? []} x={textLeft} wrap={`label-${side}`} mixed={mixed} />
          </text>
        ))
      ) : (
        <text x={textLeft} y={labelY} {...labelFont} className={`node-label pk-diff-text${fileNode ? ' file-path' : ''}`}>
          <LabelLines lines={shown} x={textLeft} wrap="label" mixed={mixed} />
        </text>
      )}
    </>
  )
}

/**
 * The font a label's `text` element sets: a label of one format is set in it whole (an identifier for code, the
 * label's sans for text), marked as that run (`labelRun`); a mixed one sets none, and each run its own (`LineRuns`).
 */
function runsFont(runs: readonly LabelRun[]): object {
  const format = runsFormat(runs)
  if (format === 'mixed') return {}
  return {...(format === 'code' ? identifier : {}), ...labelRun(format)}
}

/**
 * A line's runs: its text, in the font its label's `text` sets, when the label has one format; else a `tspan` for each
 * run, in its own font and marked as its run.
 */
function LineRuns({runs, mixed}: {runs: readonly LabelRun[]; mixed: boolean}) {
  if (!mixed) return runs.map(run => run.text).join('')
  return keyed(runs, run => `${run.format}:${run.text}`).map(([key, run]) => (
    <tspan key={key} {...(run.format === 'code' ? identifier : {})} {...labelRun(run.format)}>
      {run.text}
    </tspan>
  ))
}

/** A label's lines: its runs, or a line under the first for each line it wraps onto, each marked part of `wrap`. */
function LabelLines({lines, x, wrap, mixed}: {lines: readonly (readonly LabelRun[])[]; x: number; wrap: string; mixed: boolean}) {
  if (lines.length === 1) return <LineRuns runs={lines[0] ?? []} mixed={mixed} />
  return keyed(lines, line => line.map(run => run.text).join('')).map(([key, line], index) => (
    <tspan key={key} x={x} dy={index ? cardTextMetrics.labelLine : 0} {...{[wrapAttribute]: wrap}}>
      <LineRuns runs={line} mixed={mixed} />
    </tspan>
  ))
}

/** The detail at the right of a card's kind line (a file's path line); when it differs between revisions, the two crossfade. */
function CardDetail({node, text}: {node: TransitionNode; text: CardLinesLayout}) {
  const {textRight, kindY, details, shownDetails} = text
  return details[0] !== details[1] && node.before && node.after
    ? shownDetails.map((shown, index) =>
        shown ? (
          <text
            key={index ? 'after' : 'before'}
            x={textRight}
            y={kindY}
            textAnchor="end"
            {...identifier}
            className="node-detail"
            opacity={index ? node.local : 1 - node.local}
          >
            {shown}
          </text>
        ) : null,
      )
    : (shownDetails[1] ?? shownDetails[0]) && (
        <text x={textRight} y={kindY} textAnchor="end" {...identifier} className="node-detail pk-diff-text">
          {shownDetails[1] ?? shownDetails[0]}
        </text>
      )
}
