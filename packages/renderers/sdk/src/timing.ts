// How far through a window a comparison's progress is. A primitive the SDK uses itself (`stepProgress`) and the kit
// builds on (its staged motion), so it lives here. It is internal: the `/timing` entry isn't part of
// `@githubnext/projections-sdk`, which re-exports other entries only.
import {windowMiddle} from './constants.js'

/**
 * Linear progress through a window centred on `time`, `radius` either side: 0 before it, 1 after it, and exactly one
 * half at its centre. A window with no width (or no measurable one: a `radius` that isn't positive, NaN included) is a
 * step at `time`.
 */
export function windowProgress(t: number, time: number, radius: number): number {
  if (radius > 0) return Math.max(0, Math.min(1, windowMiddle + (t - time) / (2 * radius)))
  return t < time ? 0 : 1
}
