// Which way the workflow runs: left to right, as github.com draws a run, where that fits the stage across at a readable
// size, else top to bottom where that does.

import {pixelTolerance} from './constants.js'

/** Left to right (`'horizontal'`, a column per stage of the needs) or top to bottom (`'vertical'`, a row per stage). */
export type Orientation = 'horizontal' | 'vertical'

/**
 * Whether a drawing `width` units wide opens with all of it in view across a stage `stage` px wide, with `padding` px at
 * each side, whatever the stage's height: whether it fits across at the text floor `floor` (see `useOpeningFloor`; 0
 * when it has no text). The kit's stage zoom opens a drawing fitted to the stage (no wider than its width's fit) unless
 * that draws its smallest text below the floor, then at the floor (`openingZoom`), so the floor is the widest it opens
 * at. Fitting there, it fits; a drawing that fits across only a hair below the floor, within the opening's tolerance,
 * could still open at the floor and scroll sideways once a short stage fits its height, so it doesn't count.
 */
export function fitsAcross(width: number, stage: number, padding: number, floor: number): boolean {
  return width * floor <= Math.max(0, stage - 2 * padding) + pixelTolerance
}

/**
 * The way a workflow runs on a stage `stage` px wide, given how wide it draws each way (`widths`, units): left to
 * right where that opens with every column in view (`fitsAcross`), as github.com draws a run; else top to bottom where
 * that does, rather than opening at the text floor with the first stages past the stage's edge; else whichever is
 * narrower, so the view pans across as little as it can. Left to right until the stage has been measured.
 */
export function direction(widths: Record<Orientation, number>, stage: number, padding: number, floor: number): Orientation {
  if (stage <= 0 || fitsAcross(widths.horizontal, stage, padding, floor)) return 'horizontal'
  if (fitsAcross(widths.vertical, stage, padding, floor)) return 'vertical'
  return widths.vertical < widths.horizontal ? 'vertical' : 'horizontal'
}
