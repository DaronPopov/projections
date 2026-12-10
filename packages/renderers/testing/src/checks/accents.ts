// The check that change hues never stack: no change or accent color is drawn directly on a background of another.
import type {ComparisonMode} from '@githubnext/projections-renderer-sdk/protocol'
import type {AccentPaint, NestedAccent, StageSubject} from '../types.js'
import type {CheckDriver} from './catalog.js'
import {limit, progressModes, type Checks} from './support.js'

/** Where the check looks: the diff, and the animation after each step (or midway through a progress mode). */
export async function presentations(
  driver: CheckDriver,
  subject: StageSubject,
  modes: readonly ComparisonMode[],
): Promise<{where: string; load: () => Promise<unknown>}[]> {
  if (subject.mode === 'extraction') return [{where: 'The extraction', load: () => driver.load(subject, {progress: 1})}]
  const views: {where: string; load: () => Promise<unknown>}[] = []
  if (modes.includes('diff')) {
    views.push({where: 'In the diff', load: () => driver.load(subject, {progress: 1, comparisonMode: 'diff', highlighting: 1})})
  }
  if (modes.includes('animated')) {
    const {steps} = await driver.load(subject, {progress: 0, comparisonMode: 'animated'})
    const ends = steps.filter(end => end > 0 && end < 1)
    const at = ends.length ? ends.filter((_, index) => index % Math.ceil(ends.length / 8) === 0) : [0.5]
    // The first loads the animation (the diff may have been loaded since), the rest seek through it.
    at.forEach((progress, index) => {
      views.push({
        where: `At progress ${Math.round(progress * 1000) / 1000}`,
        load: () =>
          index ? driver.seek(progress, {highlighting: 1}) : driver.load(subject, {progress, comparisonMode: 'animated', highlighting: 1}),
      })
    })
  } else {
    const progressMode = modes.find(mode => progressModes.includes(mode))
    if (progressMode) {
      views.push({
        where: 'At progress 0.5',
        load: () => driver.load(subject, {progress: 0.5, comparisonMode: progressMode, highlighting: 1}),
      })
    }
  }
  return views
}

const named = (paint: AccentPaint) => `${paint.element} (${paint.family} ${paint.property})`

/**
 * Whether a paint breaks the rule: a hue drawn directly on a background of another. A hue on its own tint (a modified
 * card's amber status on its light amber band, a pill's word on its fill) is one.
 */
const nests = ({outer, inner}: NestedAccent) => inner.family !== outer.family

export const accentChecks: Pick<Checks, 'nested-accents'> = {
  async 'nested-accents'(driver, subject, {modes}) {
    const failures = new Map<string, {line: string; count: number}>()
    for (const {where, load} of await presentations(driver, subject, modes)) {
      await load()
      await driver.measure('settle')
      for (const {outer, inner} of (await driver.measure<NestedAccent[]>('accents')).filter(nests)) {
        const line = `${where}: ${named(inner)} is drawn on ${named(outer)}`
        const key = `${where}|${line.replaceAll(/\[data-entity-id="[^"]*"\]/gu, '')}`
        const found = failures.get(key)
        if (found) found.count += 1
        else failures.set(key, {line, count: 1})
      }
    }
    const lines = [...failures.values()].map(({line, count}) => (count > 1 ? `${line} (${count} like it)` : line))
    return lines.length > limit ? [...lines.slice(0, limit), `… and ${lines.length - limit} more.`] : lines
  },
}
