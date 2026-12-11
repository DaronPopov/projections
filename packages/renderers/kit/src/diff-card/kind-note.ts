// Where a diff card's kind line puts its note: beside the kind, or on a line of its own, the view's context apart.
import {noteParts} from '../card-text.js'
import type {DiffCardSpan} from './metrics.js'

/** What a kind line's note parts are joined with, and the note follows the kind with. */
const separator = ' · '

/** A kind line's note: as shown alone and after the kind, its first `context` characters describing the view. */
export interface KindNote {
  note: string
  noteText: string
  context: number
  detail: string | undefined
}

/** Where a kind line's note and detail go (see `notePlacement`). */
export interface NotePlacement {
  /** Whether the detail stays at the right of the kind's last line. */
  detailBeside: boolean
  /** The note's spans after the kind's last line. */
  beside: DiffCardSpan[]
  /** The note on a line of its own before the detail's lines, or empty. */
  before: string
  /** The view's context on a line of its own after them, or empty. */
  after: string
}

/**
 * A kind line's note as spans: its first `context` characters and a separator (the one before them beside the kind,
 * the one after them on a line of their own), describing the view around the card, marked as context (see `noteParts`).
 */
export function noteSpans(shown: string, context: number): DiffCardSpan[] {
  return noteParts(shown, context && context + separator.length).map(part => ({
    text: part.text,
    tone: 'note',
    ...(part.context ? {context: true} : {}),
  }))
}

/**
 * Where a kind line's note goes, given whether a note and `extra` monospace characters `fit` beside the kind's last
 * line. The part of the note that describes the card (`Inferred`) and the detail are placed as they would be without
 * the part that describes the view around it (see `KindLineText.context`), so a count that comes and goes moves
 * nothing else: that part follows them beside the kind where it fits too, else takes a line of its own, last. A kind
 * cut short puts its whole note on a line of its own.
 */
export function notePlacement(kind: KindNote, fits: (note: string, extra: number) => boolean, kindCut: boolean): NotePlacement {
  const rest = kind.noteText.slice(kind.context && kind.context + separator.length)
  const detail = kind.detail?.length
  const detailBeside = detail !== undefined && fits(rest, detail)
  const restBeside = !kindCut && (detailBeside || fits(rest, 0))
  const allBeside = restBeside && fits(kind.noteText, detailBeside ? detail : 0)
  const described = !restBeside && rest !== ''
  // What reads beside the kind: the whole note, else what follows its context, else nothing.
  const besideSpans = () => {
    if (allBeside) return noteSpans(kind.noteText, kind.context)
    return restBeside ? noteSpans(rest, 0) : []
  }
  return {
    detailBeside,
    beside: besideSpans(),
    before: described ? kind.note : '',
    after: allBeside || described ? '' : kind.note.slice(0, kind.context),
  }
}
