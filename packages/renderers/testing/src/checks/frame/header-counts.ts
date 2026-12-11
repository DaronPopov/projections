// The check that a header's count is what its group visibly lists (probe call `headerCounts`).
import type {ComparisonMode} from '@githubnext/projections-renderer-sdk/protocol'
import type {HeaderCount, StageSubject} from '../../types.js'
import type {CheckDriver} from '../catalog.js'
import {Skip, limit, type Checks} from '../support.js'
import {knownIds} from './summary-figures.js'
import {namedIds} from '../../constants.js'

/** One way a host presents the subject, and how a failure names it. */
interface Presentation {
  where: string
  options: {progress: number; comparisonMode?: ComparisonMode; pane?: 'before' | 'after'}
}

/**
 * Every way the renderer presents the subject: an extraction as it is; a comparison in the diff, in each held pane and
 * at each end of the animation (when it has no held pane, which draws the same revision), as far as its modes go. The diff draws both revisions and each pane or end one, so a
 * count taken over the wrong revision shows in one of them.
 */
export function presentations(subject: StageSubject, modes: readonly ComparisonMode[]): Presentation[] {
  if (subject.mode === 'extraction') return [{where: 'In the extraction', options: {progress: 1}}]
  const shown: Presentation[] = []
  if (modes.includes('diff')) shown.push({where: 'In the diff', options: {progress: 1, comparisonMode: 'diff'}})
  const held = (['side-by-side', 'swipe'] as const).find(mode => modes.includes(mode))
  if (held) {
    shown.push(
      {where: 'In the Before pane', options: {progress: 0, comparisonMode: held, pane: 'before'}},
      {where: 'In the After pane', options: {progress: 1, comparisonMode: held, pane: 'after'}},
    )
  }
  // The ends of the animation draw the revisions a held pane does: checked only where there is no pane.
  if (!held && modes.includes('animated')) {
    shown.push(
      {where: 'At Before (progress 0)', options: {progress: 0, comparisonMode: 'animated'}},
      {where: 'At After (progress 1)', options: {progress: 1, comparisonMode: 'animated'}},
    )
  }
  return shown
}

/** The numbers a count's label shows, in order, each read whatever the locale groups its digits with. */
export function labelNumbers(label: string): number[] {
  return [...label.matchAll(/\d+(?:[.,\u00a0\u202f' ]\d{3})*/gu)].map(([digits]) => Number(digits.replaceAll(/\D/gu, '')))
}

/**
 * What is wrong with one counted element: a count that isn't what it lists; for a list cut short, a total that isn't
 * the items it names, names items the documents don't have, or rows it lists that aren't among them; and a label that
 * doesn't read the count (`500`), or `500 of 600` when it is cut.
 */
export function headerCountFailures(where: string, header: HeaderCount, known?: ReadonlySet<string>): string[] {
  const name = header.title ? `"${header.title}" (${header.element})` : header.element
  const failures: string[] = []
  if (header.count !== header.listed) {
    failures.push(
      `${where}, ${name} counts ${header.count} but visibly lists ${header.listed}: a header counts the rows its group lists, so count it from the entries they are drawn from (the kit's Group count, listedCount), not from a list of its own. Each row it lists is marked listedMark() (EntityCard and Fold mark themselves), a closed fold standing for its items.`,
    )
  }
  const {total, source = [], listedIds = []} = header
  if (total !== undefined) {
    if (total !== source.length) {
      failures.push(
        `${where}, ${name} says its list is cut from ${total} items but names ${source.length} (data-projections-count-source).`,
      )
    }
    if (total < header.count) failures.push(`${where}, ${name} lists ${header.count} of ${total}: more than its list is cut from.`)
    const unknown = known ? source.filter(id => !known.has(id)) : []
    if (unknown.length) {
      failures.push(
        `${where}, ${name} is cut from ${unknown.length} ${unknown.length === 1 ? 'item' : 'items'} neither document has: ${unknown.slice(0, namedIds).join(', ')}.`,
      )
    }
    const sourced = new Set(source)
    const stray = listedIds.filter(id => !sourced.has(id))
    if (stray.length) {
      failures.push(
        `${where}, ${name} lists ${stray.length} ${stray.length === 1 ? 'row' : 'rows'} not among the items it is cut from: ${stray.slice(0, namedIds).join(', ')}.`,
      )
    }
  }
  if (header.label !== undefined) {
    const read = labelNumbers(header.label)
    const expected = total !== undefined && total > header.count ? [header.count, total] : [header.count]
    if (read.slice(0, expected.length).join(' ') !== expected.join(' ') || read.length > expected.length) {
      const says = expected.length > 1 ? `"${expected[0]} of ${expected[1]}"` : `${expected[0]}`
      failures.push(`${where}, ${name} declares a count of ${says} but its label reads "${header.label}".`)
    }
  }
  return failures
}

export const headerCountChecks: Pick<Checks, 'header-counts'> = {
  async 'header-counts'(driver: CheckDriver, subject: StageSubject, {modes}) {
    const failures: string[] = []
    const known = knownIds(subject)
    let counted = 0
    for (const {where, options} of presentations(subject, modes)) {
      await driver.load(subject, options)
      await driver.measure('settle')
      const headers = await driver.measure<HeaderCount[]>('headerCounts')
      counted += headers.length
      for (const header of headers) failures.push(...headerCountFailures(where, header, known))
      if (failures.length >= limit) break
      // A renderer whose first presentation (the diff, when it has one) counts nothing draws no counted header: the
      // kit's Group counts in every mode, and the diff's union draws every tray a pane does. Skip loading the rest.
      if (!counted) break
    }
    if (!counted && !failures.length) throw new Skip('The renderer draws no counted header (data-projections-count).')
    return failures.length > limit ? [...failures.slice(0, limit), `… and ${failures.length - limit} more.`] : failures
  },
}
