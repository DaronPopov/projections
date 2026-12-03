// The cards routes keep clear of, indexed by where they are.
import {sampleSpline, type Spline} from '../../splines.js'
import type {RouteBox} from './context.js'

/** Room kept between a direct S and any card it passes. */
export const routeClearance = 8
/** The side of the square cells cards are indexed in, in layout units: about a card's width. */
const cellSize = 256

type Bounds = readonly [left: number, right: number, top: number, bottom: number]

/**
 * Whether a route keeps `routeClearance` from every card but its own (`clear`), and which cards' clearance boxes may
 * meet a rectangle (`cardsNear`: every one that does, and a few more). Cards are kept in square cells, so a route is
 * tested only against the cards near it.
 */
export function clearance(
  cards: ReadonlySet<string>,
  box: (id: string) => RouteBox,
): {clear: (route: Spline, own: readonly string[]) => boolean; cardsNear: (...bounds: Bounds) => Set<string>} {
  const bounds = new Map<string, Bounds>(
    [...cards].map(id => {
      const card = box(id)
      return [
        id,
        [
          card.x - card.width / 2 - routeClearance,
          card.x + card.width / 2 + routeClearance,
          card.y - card.height / 2 - routeClearance,
          card.y + card.height / 2 + routeClearance,
        ],
      ]
    }),
  )
  const cells = new Map<number, string[]>()
  const range = (low: number, high: number) => [Math.floor(low / cellSize), Math.floor(high / cellSize)] as const
  const key = (column: number, row: number) => (column + 0x100000) * 0x200000 + (row + 0x100000)
  for (const [id, [left, right, top, bottom]] of bounds) {
    const [c0, c1] = range(left, right),
      [r0, r1] = range(top, bottom)
    for (let column = c0; column <= c1; column++) {
      for (let row = r0; row <= r1; row++) {
        const list = cells.get(key(column, row))
        if (list) list.push(id)
        else cells.set(key(column, row), [id])
      }
    }
  }
  const cardsNear = (left: number, right: number, top: number, bottom: number): Set<string> => {
    const found = new Set<string>()
    const [c0, c1] = range(left, right),
      [r0, r1] = range(top, bottom)
    for (let column = c0; column <= c1; column++) {
      for (let row = r0; row <= r1; row++) for (const id of cells.get(key(column, row)) ?? []) found.add(id)
    }
    return found
  }
  const clear = (route: Spline, own: readonly string[]) => {
    const samples = sampleSpline(route, 4)
    // Runs of samples with their bounds: a card is tested only against the runs that reach it.
    for (let from = 0; from < samples.length; from += 16) {
      const to = Math.min(samples.length, from + 16)
      let left = Infinity,
        right = -Infinity,
        top = Infinity,
        bottom = -Infinity
      const run = samples.slice(from, to)
      for (const {x, y} of run) {
        left = Math.min(left, x)
        right = Math.max(right, x)
        top = Math.min(top, y)
        bottom = Math.max(bottom, y)
      }
      for (const id of cardsNear(left, right, top, bottom)) {
        const card = bounds.get(id)
        if (!card || own.includes(id)) continue
        const [x0, x1, y0, y1] = card
        if (right <= x0 || left >= x1 || bottom <= y0 || top >= y1) continue
        if (run.some(point => point.x > x0 && point.x < x1 && point.y > y0 && point.y < y1)) return false
      }
    }
    return true
  }
  return {clear, cardsNear}
}
