// The check that a rounded, edged box draws its edge over what fills its corners, and that what an edged box holds
// keeps off its edge (probe call `frames`).
import type {CoveredFrame} from '../types.js'
import {limit, primaryMode, type Checks} from './support.js'

function describeFrame({element, fill, rule, side, gap, text, inset}: CoveredFrame): string {
  if (text !== undefined && side) {
    return `"${text}" is drawn ${inset}px from ${element}'s ${side} edge, touching it: pad what the box holds (a \`Group\` pads content that isn't a card, a table or a fold; a renderer's own rows pad their cells)`
  }
  if (rule) return `\`${rule}\` draws in the \`::after\` of ${element}, a kit frame, which is its edge: draw it in an element of its own`
  if (side && gap) {
    return `${fill} draws no ${side} edge in ${element}, whose other rows draw it, so the frame's edge breaks off beside it: draw it there too`
  }
  if (side) {
    return `${fill} draws its ${side} edge against ${element}'s, so the two read as one thick line: set it in from the frame's edge`
  }
  return `${fill} fills a rounded corner of ${element} over its edge: draw the edge over it (the kit's \`pk-frame\`)`
}

export const edgeChecks: Pick<Checks, 'frame-edges'> = {
  async 'frame-edges'(driver, subject, {modes}) {
    const failures = new Map<string, {line: string; count: number}>()
    for (const colorMode of ['light', 'dark'] as const) {
      await driver.load(subject, {progress: 1, colorMode, ...primaryMode(subject, modes)})
      await driver.measure('settle')
      for (const frame of await driver.measure<CoveredFrame[]>('frames')) {
        const line = describeFrame(frame)
        const key = line.replaceAll(/\[data-entity-id="[^"]*"\]/gu, '')
        const found = failures.get(key)
        if (found) found.count += 1
        else failures.set(key, {line, count: 1})
      }
    }
    const lines = [...failures.values()].map(({line, count}) => (count > 1 ? `${line} (${count} like it)` : line))
    return lines.length > limit ? [...lines.slice(0, limit), `… and ${lines.length - limit} more.`] : lines
  },
}
