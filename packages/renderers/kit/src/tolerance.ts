// How the kit's layout tells positions apart: two closer than `pixelTolerance` are the same one. Internal to the kit.
import {pixelTolerance} from './constants.js'

/** Whether two points are the same one: closer than `pixelTolerance`. */
export const samePoint = (a: {x: number; y: number}, b: {x: number; y: number}): boolean =>
  Math.hypot(a.x - b.x, a.y - b.y) < pixelTolerance
