// How a transition is framed: each open module's frame, the box the stage fits, round both endpoints' cards, and where
// a view that opens at the text floor opens.
import {contentStart} from '@githubnext/projections-renderer-kit'
import {compositionMargin as margin, emptyComposition as emptyBounds, openingInset} from './constants.js'
import {moduleFrames, type Box, type ModuleFrame} from './module-frames.js'
import {openedModules} from './open-modules.js'
import type {DiTransition} from './transition.js'

/**
 * Each open module's frame (`moduleFrames`) round both endpoints' cards, so a frame never resizes while scrubbing, and
 * the box round every card and frame, `compositionMargin` out, which the stage fits; `open` names the modules the person opened.
 */
export function transitionFraming(transition: DiTransition, open: ReadonlySet<string>): {frames: ModuleFrame[]; bounds: Box} {
  const boxes = transition.endpoints.units.map((unit): [string, Box] => [
    unit.id,
    {x: unit.x - unit.width / 2, y: unit.y - transition.height / 2, width: unit.width, height: unit.height},
  ])
  const frames = moduleFrames(transition.groups, new Map(boxes), openedModules(transition.groups, open))
  const all = [...boxes.map(([, box]) => box), ...frames]
  if (!all.length) return {frames, bounds: emptyBounds}
  const x = Math.min(...all.map(box => box.x)) - margin
  const y = Math.min(...all.map(box => box.y)) - margin
  const right = Math.max(...all.map(box => box.x + box.width)) + margin
  const bottom = Math.max(...all.map(box => box.y + box.height)) + margin
  return {frames, bounds: {x, y, width: right - x, height: bottom - y}}
}

/**
 * Where a view of the transition that opens at the text floor opens (`contentStart`): centred at the top, on the
 * `drawn` cards and the module frames, so no card or frame's heading is cut at its left or top edge.
 */
export function transitionStart(
  drawn: readonly {x: number; y: number; width: number; height: number}[],
  transition: DiTransition,
  frames: readonly ModuleFrame[],
  bounds: Box,
  padding: Parameters<typeof contentStart>[2],
): ReturnType<typeof contentStart> {
  const cards = drawn.map(unit => ({x: unit.x - unit.width / 2, y: unit.y - transition.height / 2, width: unit.width, height: unit.height}))
  return contentStart([...cards, ...frames], bounds, padding, openingInset, 'centre')
}
