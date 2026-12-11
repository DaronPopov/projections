// Numbers read compactly on cards (`12K`), with enough precision that a changed one never reads the same twice.
import {compactFractionDigits, fullFractionDigits} from '../constants.js'

/** Compact formats, least precise first; past them a number is written out in full. */
const compactSteps = compactFractionDigits.map(digits => ({notation: 'compact', maximumFractionDigits: digits}) as const)

/**
 * A formatter that reads numbers compactly in `locale` (`1.8T`), with the fewest fraction digits that keep every value
 * in `distinct` apart (`1.8T → 1.83T`), or writes them out in full (`1,800,000,000,000 → 1,800,000,000,001`) when no
 * compact form does. Pass a changed number's two values, so its change never reads `1.8T → 1.8T`.
 */
export function compactNumbers(distinct: readonly number[] = [], locale?: string): (value: number) => string {
  const values = [...new Set(distinct)]
  for (const options of compactSteps) {
    const format = new Intl.NumberFormat(locale, options)
    if (new Set(values.map(value => format.format(value))).size === values.length) return value => format.format(value)
  }
  const full = new Intl.NumberFormat(locale, {maximumFractionDigits: fullFractionDigits})
  return value => full.format(value)
}
