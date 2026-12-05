// What a person sees at a glance in each unit: boxed values, boxes that touch, text painted over text, tables whose cells repeat their headings,
// lines with more than one emphasis, and card status outside a footer band (probe call `craft`). The craft checks read it.
import type {CraftReport} from '../types.js'
import {familyHues} from './accents/hues.js'
import {describe} from './paint.js'
import {boxesIn, touching} from './craft/boxes.js'
import {mixedLines} from './craft/lines.js'
import {overlappingText} from './craft/overlaps.js'
import {repeatedHeadings} from './craft/tables.js'
import {looseStatuses} from './craft/bands.js'
import {shown} from './craft/shared.js'

const unitSelector = '[data-projections-unit], [data-entity-id]'

/** The text a unit shows, outside nested units, `sr-only` text and SVG. */
function textLength(unit: Element): number {
  let length = 0
  const walker = document.createTreeWalker(unit, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement
    if (!parent || parent.closest('svg') || !shown(parent)) continue
    length += node.textContent?.trim().length ?? 0
  }
  return length
}

/**
 * Each top-level unit's craft measurements, outermost units only, the document's tables that repeat their headings, and
 * its card status that no footer band holds.
 */
export function craft(root: Element = document.body): CraftReport {
  const units = [...root.querySelectorAll(unitSelector)].filter(unit => !unit.parentElement?.closest(unitSelector) && shown(unit))
  const hues = familyHues()
  return {
    units: units.map(unit => {
      const boxes = boxesIn(unit, hues)
      return {
        unit: describe(unit),
        text: textLength(unit),
        boxes: boxes.filter(box => !box.changed).reduce((sum, box) => sum + (box.selectable ? 0.5 : 1), 0),
        examples: boxes
          .filter(box => !box.changed)
          .slice(0, 3)
          .map(box => describe(box.element)),
        touching: touching(boxes),
        overlapping: overlappingText(unit, unitSelector),
        mixed: mixedLines(unit, hues),
      }
    }),
    tables: repeatedHeadings(root),
    bands: looseStatuses(root),
  }
}
