// The check that a dashed line or edge marks a removed item only (probe call `dashes`).
import type {UnremovedDash} from '../types.js'
import {presentations} from './accents.js'
import {limit, type Checks} from './support.js'

export const dashChecks: Pick<Checks, 'dashes-removed'> = {
  async 'dashes-removed'(driver, subject, {modes}) {
    const failures = new Map<string, {line: string; count: number}>()
    for (const {where, load} of await presentations(driver, subject, modes)) {
      await load()
      await driver.measure('settle')
      for (const {element, property, dash} of await driver.measure<UnremovedDash[]>('dashes')) {
        const line = `${where}: ${element} draws a dashed ${property} (${dash}px dashes) but isn't marked removed: dashes mean removed, so draw it solid or dotted (dashes of 2px or less), or mark it removed (\`data-change="removed"\`)`
        const key = `${where}|${line.replaceAll(/\[data-entity-id="[^"]*"\]/gu, '').replaceAll(/[\d.]+px/gu, '')}`
        const found = failures.get(key)
        if (found) found.count += 1
        else failures.set(key, {line, count: 1})
      }
    }
    const lines = [...failures.values()].map(({line, count}) => (count > 1 ? `${line} (${count} like it)` : line))
    return lines.length > limit ? [...lines.slice(0, limit), `… and ${lines.length - limit} more.`] : lines
  },
}
