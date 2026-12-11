import {wrapText} from '@githubnext/projections-renderer-kit'
import {fitRounding, freeLineDivisor} from './constants.js'
import {
  lineRoom,
  monoAdvance,
  pillGap,
  sansAdvance,
  type DiCardTextInput,
  type DiDependencyPiece,
  type DiFacetPart,
  type DiFacetPiece,
} from './geometry.js'

/* Runs of a diff card's text flowed onto its lines: a changed facet's name and values, and the links it gained and lost. */

/**
 * Runs of text flowed onto lines `width` wide: a run that doesn't fit what's
 * left of a line starts the next one; a wrapping run longer than a whole line
 * fills what's left (when that's a fair share) and continues on the next,
 * broken by the kit's `wrapText`, never inside a word. Nothing is dropped but
 * spaces at a line's start, and a word longer than a whole line, which is cut
 * with an ellipsis (the card's tooltip has it whole).
 */
export function flowRuns<P>(runs: readonly {part: P; text: string; advance: number; wrap: boolean}[], width: number) {
  const lines: {part: P; text: string}[][] = [[]]
  let x = 0
  for (const run of runs) {
    let text = run.text
    while (text) {
      if (x === 0) text = text.trimStart()
      if (!text) break
      const free = Math.floor((width - x) / run.advance + fitRounding)
      const full = Math.floor(width / run.advance + fitRounding)
      if (text.trimEnd().length <= free) {
        lines.at(-1)!.push({part: run.part, text})
        x += text.length * run.advance
        break
      }
      if (x > 0 && (!run.wrap || text.trimEnd().length <= full || free < full / freeLineDivisor)) {
        lines.push([])
        x = 0
        continue
      }
      if (!run.wrap) {
        lines.at(-1)!.push({part: run.part, text})
        x += text.length * run.advance
        break
      }
      const head = wrapText(text, Math.max(1, free))[0]!
      // Text sharing a line with earlier runs breaks there only between words; a word cut short starts the next line.
      if (x > 0 && !text.startsWith(head)) {
        lines.push([])
        x = 0
        continue
      }
      lines.at(-1)!.push({part: run.part, text: head})
      // A word longer than a whole line is cut: the run ends there.
      text = text.startsWith(head) ? text.slice(head.length) : ''
      lines.push([])
      x = 0
    }
  }
  return lines.filter(line => line.length)
}

/** A facet change, flowed whole: its name, the old value (struck through), the arrow, then the new value. */
export function facetLines(facet: DiCardTextInput['facets'][number]): DiFacetPiece[][] {
  const value = facet.identifier ? monoAdvance : sansAdvance
  return flowRuns<DiFacetPart>(
    [
      {part: 'key', text: `${facet.key} `, advance: sansAdvance, wrap: false},
      {part: 'was', text: facet.before, advance: value, wrap: true},
      {part: 'arrow', text: ' → ', advance: sansAdvance, wrap: false},
      {part: 'now', text: facet.after, advance: value, wrap: true},
    ],
    lineRoom,
  )
}

/** Links gained and lost, each whole (its sign and the name it points at) on as few lines as fit; a name longer than a line wraps. */
export function dependencyLines(dependencies: DiCardTextInput['dependencies']): DiDependencyPiece[][] {
  const lines: DiDependencyPiece[][] = [[]]
  const sign = 2 * monoAdvance
  let x = 0
  dependencies.forEach((dependency, index) => {
    const width = sign + dependency.name.length * monoAdvance
    if (x > 0 && x + pillGap + width > lineRoom) {
      lines.push([])
      x = 0
    }
    if (width <= lineRoom || x > 0) {
      lines.at(-1)!.push({index, sign: true, text: dependency.name})
      x += (x > 0 ? pillGap : 0) + width
      return
    }
    // A name too long for a line continues, centred, on the next; only its first piece has the sign.
    const pieces = wrapText(dependency.name, Math.floor((lineRoom - sign) / monoAdvance + fitRounding))
    pieces.forEach((text, piece) => {
      if (piece) lines.push([])
      lines.at(-1)!.push({index, sign: piece === 0, text})
    })
    x = (pieces.length > 1 ? 0 : sign) + pieces.at(-1)!.length * monoAdvance
  })
  return lines.filter(line => line.length)
}
