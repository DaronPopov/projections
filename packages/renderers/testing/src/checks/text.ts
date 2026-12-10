// The checks that text wraps between words, never inside one, that text wraps before it is cut, that a card's kind
// label outranks its note, that a subject icon leads its word, never a row, and that a name sits on its value's first
// line (probe calls `textBreaks`, `textCuts`, `kindLines`, `subjectIcons` and `labelLines`).
import type {KindLineCut, LabelLine, StageSubject, SubjectIconPlacement, TextCut, WordBreak} from '../types.js'
import {titleLines} from '../constants.js'
import type {CheckDriver} from './catalog.js'
import {limit, progressModes, type Checks, type Settings} from './support.js'

/**
 * Where the text checks look: the extraction, or the diff, at full and phone width (HTML text wraps differently at
 * each), and a progress mode's two ends (cards there fit their text to one size and cut it).
 */
function views(driver: CheckDriver, subject: StageSubject, {modes, phoneWidth}: Settings): {where: string; load: () => Promise<unknown>}[] {
  if (subject.mode === 'extraction') {
    return [
      {where: 'The extraction', load: () => driver.load(subject, {progress: 1})},
      {where: 'The extraction at phone width', load: () => driver.load(subject, {progress: 1, width: phoneWidth})},
    ]
  }
  const found: {where: string; load: () => Promise<unknown>}[] = []
  if (modes.includes('diff')) {
    found.push(
      {where: 'In the diff', load: () => driver.load(subject, {progress: 1, comparisonMode: 'diff'})},
      {where: 'In the diff at phone width', load: () => driver.load(subject, {progress: 1, comparisonMode: 'diff', width: phoneWidth})},
    )
  }
  const progressMode = modes.find(mode => progressModes.includes(mode))
  if (progressMode) {
    for (const progress of [0, 1]) {
      found.push({where: `At progress ${progress}`, load: () => driver.load(subject, {progress, comparisonMode: progressMode})})
    }
  }
  return found
}

/** Runs `measure` in each view, one line per finding (`line`), like findings counted once. */
async function collect<T>(
  driver: CheckDriver,
  subject: StageSubject,
  settings: Settings,
  measure: () => Promise<readonly T[]>,
  line: (where: string, item: T) => string,
): Promise<string[]> {
  const failures = new Map<string, {line: string; count: number}>()
  for (const {where, load} of views(driver, subject, settings)) {
    await load()
    await driver.measure('settle')
    for (const item of await measure()) {
      const text = line(where, item)
      const key = text.replaceAll(/\[data-entity-id="[^"]*"\]/gu, '').replace(/^[^:]*: /u, '')
      const seen = failures.get(key)
      if (seen) seen.count += 1
      else failures.set(key, {line: text, count: 1})
    }
  }
  const lines = [...failures.values()].map(({line: text, count}) => (count > 1 ? `${text} (${count} like it)` : text))
  return lines.length > limit ? [...lines.slice(0, limit), `… and ${lines.length - limit} more.`] : lines
}

export const textChecks: Pick<Checks, 'text-breaks' | 'wrap-before-cut' | 'kind-lines' | 'subject-icons' | 'label-lines'> = {
  'text-breaks': (driver, subject, settings) =>
    collect(
      driver,
      subject,
      settings,
      () => driver.measure<WordBreak[]>('textBreaks'),
      (where, {element, text, apart}) =>
        apart !== undefined
          ? `${where}: ${element} sets its separator ${apart}px from its value, at "${text}": draw a list's separator straight after its value's last character, in the box that wraps the value (the kit's \`ValueList\`), not after a box as wide as the line`
          : `${where}: ${element} breaks a line inside a word, at "${text}": break only after a space or one of , . _ / - :, before a capital inside a camelCase name, or before a ( [ or < that opens an argument list, index or generic (the kit's \`wrapText\`, or \`BreakableText\` in HTML), and cut a word longer than the line with an ellipsis`,
    ),
  'wrap-before-cut': (driver, subject, settings) =>
    collect(
      driver,
      subject,
      settings,
      () => driver.measure<TextCut[]>('textCuts'),
      (where, {element, text, lines}) =>
        lines > 1
          ? `${where}: ${element} cuts "${text}" on its ${lines} lines, though it could wrap onto ${titleLines}: wrap a title or value between its words onto up to ${titleLines} lines, growing its box, before cutting it (the kit's \`cardLabelLines\`, \`titleLines\`)`
          : `${where}: ${element} cuts "${text}" on one line, though it could wrap between its words: let a title or value wrap, growing its box (the kit's \`BreakableText\` in HTML, \`cardLabelLines\` on a graph card), and cut only past ${titleLines} lines, keeping the part that tells it apart (\`cutKeepingEnd\`)`,
    ),
  'kind-lines': (driver, subject, settings) =>
    collect(
      driver,
      subject,
      settings,
      () => driver.measure<KindLineCut[]>('kindLines'),
      (where, {element, kind, cut, note}) =>
        cut === 'start'
          ? `${where}: ${element} cuts its kind at its start ("${kind}"): cut a kind at its end, where it is least read (the kit's \`kindText\`)`
          : `${where}: ${element} cuts its kind ("${kind}") while its note ("${note ?? ''}") still shows: the kind is the more important label, so drop the note (to the tooltip) before cutting the kind`,
    ),
  'label-lines': (driver, subject, settings) =>
    collect(
      driver,
      subject,
      settings,
      () => driver.measure<LabelLine[]>('labelLines'),
      (where, {element, label, value, offset}) =>
        `${where}: ${element} draws the name "${label}" ${Math.abs(offset)}px ${offset < 0 ? 'below' : 'above'} the first line of its value "${value}": line a name up with its value's first line (an inline block's baseline is its last line; the kit's \`ValueList\` items take their first)`,
    ),
  'subject-icons': (driver, subject, settings) =>
    collect(
      driver,
      subject,
      settings,
      () => driver.measure<SubjectIconPlacement[]>('subjectIcons'),
      (where, {element, icon, problem}) =>
        problem === 'exposed'
          ? `${where}: ${element} shows the ${icon} icon to assistive technology: mark it aria-hidden="true" (the kit's \`Icon\` does), since its word says what it is`
          : problem === 'wordless'
            ? `${where}: ${element} shows the ${icon} icon with no word beside it: a subject icon leads a section's title or a card's kind word, never stands in for it`
            : `${where}: ${element} shows the ${icon} icon in a row, cell, chip, value or status: put a subject icon only before a section's title (\`Group\` \`icon\`) or a card's kind word (\`EntityCard\` \`icon\`)`,
    ),
}
