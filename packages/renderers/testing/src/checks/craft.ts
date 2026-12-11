// The craft checks: what a person sees at a glance (probe call `craft`). `touching` fails; the others advise
// (`adviceChecks`), since a renderer may have reason to break them.
import type {CraftReport, StageSubject} from '../types.js'
import type {CheckDriver} from './catalog.js'
import {limit, primaryMode, type Checks, type Settings} from './support.js'

const unitName = (unit: string) => unit.replaceAll(/\[data-entity-id="[^"]*"\]/gu, '')

/** The craft report at full width, and at phone width when asked, in the view a host opens (the diff, if any). */
async function reports(
  driver: CheckDriver,
  subject: StageSubject,
  {modes, phoneWidth}: Settings,
  phone: boolean,
): Promise<{where: string; report: CraftReport}[]> {
  const out: {where: string; report: CraftReport}[] = []
  const where = subject.mode === 'comparison' && primaryMode(subject, modes).comparisonMode === 'diff' ? 'In the diff' : 'At progress 1'
  for (const width of phone ? [undefined, phoneWidth] : [undefined]) {
    await driver.load(subject, {progress: 1, reuse: true, ...primaryMode(subject, modes), ...(width !== undefined ? {width} : {})})
    await driver.measure('settle')
    out.push({where: width === undefined ? where : `${where} at ${width}px`, report: await driver.measure<CraftReport>('craft')})
  }
  return out
}

/** Lines counted by kind, so one pattern repeated across many units reads once, with how many there were. */
function lines(found: {key: string; line: string}[]): string[] {
  const grouped = new Map<string, {line: string; count: number}>()
  for (const {key, line} of found) {
    const seen = grouped.get(key)
    if (seen) seen.count += 1
    else grouped.set(key, {line, count: 1})
  }
  const out = [...grouped.values()].map(({line, count}) => (count > 1 ? `${line} (${count} like it)` : line))
  return out.length > limit ? [...out.slice(0, limit), `… and ${out.length - limit} more.`] : out
}

/** What each kind of code `code-font` finds is, in the words of its message. */
const shapeNames = {
  path: 'a path',
  handler: 'a handler or package reference',
  flag: 'a flag',
  identifier: 'an identifier',
  expression: 'an expression',
  version: 'a version',
} as const

export const craftChecks: Pick<
  Checks,
  'touching' | 'repeated-headers' | 'status-bands' | 'chip-density' | 'mixed-treatments' | 'code-font'
> = {
  async touching(driver, subject, settings) {
    const found: {key: string; line: string}[] = []
    for (const {where, report} of await reports(driver, subject, settings, true)) {
      for (const unit of report.units) {
        for (const {a, b, gap} of unit.touching) {
          const how = gap < 0 ? `overlap by ${-gap}px` : `are ${gap}px apart`
          found.push({
            key: `${where}|${unitName(a)}|${unitName(b)}`,
            line: `${where}, ${a} and ${b} in ${unit.unit} ${how}: keep at least the space scale's first step between boxed values (the kit's \`Chips\` does), or show them as text`,
          })
        }
        for (const {box, side, gap} of unit.edges ?? []) {
          const how = gap < 0 ? `crosses its ${side} edge by ${-gap}px` : `is ${gap}px from its ${side} edge`
          found.push({
            key: `${where}|${unitName(box)}|${unitName(unit.unit)}|${side}`,
            line: `${where}, ${box} in ${unit.unit} ${how}: inset boxed values inside a card (the kit's \`Chips\` and \`ValueList\` straight in an \`EntityCard\` are), so none touches its frame`,
          })
        }
      }
    }
    return lines(found)
  },

  async 'repeated-headers'(driver, subject, settings) {
    const found: {key: string; line: string}[] = []
    for (const {where, report} of await reports(driver, subject, settings, false)) {
      for (const {table, repeated, cells, example} of report.tables) {
        found.push({
          key: `${where}|${unitName(table)}`,
          line: `${where}, ${repeated} of ${cells} cells in ${table} repeat both their row's and their column's heading (such as "${example}"): show a mark, or only what the headings don't say`,
        })
      }
    }
    return lines(found)
  },

  async 'status-bands'(driver, subject, settings) {
    const found: {key: string; line: string}[] = []
    for (const {where, report} of await reports(driver, subject, settings, false)) {
      for (const {card, status} of report.bands) {
        found.push({
          key: `${where}|${unitName(card)}`,
          line: `${where}, ${card} shows its change status (${status}) outside the kit's status band: draw it as a footer band across the card's bottom (the kit's \`EntityCard\` with \`change\`, or \`ChangeFooter\`), or in a row's status cell (\`ChangeStatus\`)`,
        })
      }
    }
    return lines(found)
  },

  async 'chip-density'(driver, subject, settings) {
    const found: {key: string; line: string}[] = []
    for (const {where, report} of await reports(driver, subject, settings, false)) {
      for (const unit of report.units) {
        const dense = unit.boxes > 6 || (unit.boxes >= 4 && unit.boxes * 15 > unit.text)
        if (!dense) continue
        found.push({
          key: `${where}|${unitName(unit.unit)}`,
          line: `${where}, ${unit.unit} boxes ${unit.boxes} values in ${unit.text} characters of text (such as ${unit.examples.join(', ')}): show values and settings as text (the kit's \`Facts\` and \`ValueList\`), and keep chips for a few items a reader picks out or selects`,
        })
      }
    }
    return lines(found)
  },

  async 'mixed-treatments'(driver, subject, settings) {
    const found: {key: string; line: string}[] = []
    for (const {where, report} of await reports(driver, subject, settings, false)) {
      for (const unit of report.units) {
        for (const {line, treatments} of unit.mixed) {
          found.push({
            key: `${where}|${unitName(unit.unit)}|${treatments.length}`,
            line: `${where}, a line of ${unit.unit} ("${line}") is emphasized ${treatments.length} ways (${treatments.join(', ')}): give a line one emphasis, and keep color for changes, focus and categories`,
          })
        }
      }
    }
    return lines(found)
  },

  async 'code-font'(driver, subject, settings) {
    const found: {key: string; line: string}[] = []
    for (const {where, report} of await reports(driver, subject, settings, false)) {
      for (const {kind, unit, text, shape, declared} of report.fonts) {
        found.push(
          kind === 'code'
            ? {
                key: `${where}|code|${unitName(unit)}|${shape}`,
                line:
                  declared === 'text'
                    ? `${where}, "${text}" in ${unit} is code (${shapeNames[shape ?? 'identifier']}) in a label run declared text: declare that part of the label \`code\` (the item's \`labelParts\`, or \`labelFormat\`)`
                    : `${where}, "${text}" in ${unit} is code (${shapeNames[shape ?? 'identifier']}) set in the UI font: set what a person would type or search for in monospace (the kit's \`Code\`, \`Identifier\` or \`Text variant="code"\`, or a component's \`font="code"\`)`,
              }
            : {
                key: `${where}|prose|${unitName(unit)}`,
                line:
                  declared === 'code'
                    ? `${where}, "${text}" in ${unit} is words in a label run that is code (declared, or undeclared and so code): declare the label \`text\` (the item's \`labelFormat\`, \`labelParts\`, or its kind's in a vocabulary)`
                    : `${where}, "${text}" in ${unit} is words set in the monospace font: keep labels, prose, counts and descriptions in the UI font, and monospace for code`,
              },
        )
      }
    }
    return lines(found)
  },
}
