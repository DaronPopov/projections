import {swatchEdge, swatchGap, swatchRadius, swatchShare} from './constants.js'

/**
 * Where a file's language dot goes in a comparison, relative to its centre: just above its name, else at its centre
 * when it has none; undefined when the circle has no room for one clear of its name and its change ring.
 */
export function swatchOf(r: number, text: string | undefined, labelY: number, font: number): {y: number; r: number} | undefined {
  const dot = Math.min(swatchRadius.max, Math.max(swatchRadius.min, r * swatchShare))
  const y = text === undefined ? 0 : labelY - font / 2 - swatchGap - dot
  return Math.abs(y) + dot <= r - swatchEdge ? {y, r: dot} : undefined
}

/**
 * What a file's body is filled with. Outside a comparison, its language's color. In a comparison its body is neutral
 * and its language a dot in it (`swatchOf`), so a change ring touches only neutral; where no dot fits, an unchanged
 * file keeps its language's color (it has no ring to touch) and a changed one is neutral, its language in its tooltip.
 */
export function fileBody({
  folder,
  comparing,
  changed,
  swatch,
}: {
  folder: boolean
  comparing: boolean
  changed: boolean
  swatch: {y: number; r: number} | undefined
}): 'language' | 'neutral' {
  if (folder || !comparing) return 'language'
  return swatch || changed ? 'neutral' : 'language'
}
