// A route's SVG path data as cubics: the geometry a renderer exposes for its routes, in its own drawing units.
import {lineHandles, pathArguments} from '../route-craft/constants.js'

/** A point in a route's own drawing units. */
export interface Point {
  x: number
  y: number
}

/** One cubic of a route: its ends and handles. A straight command is a cubic with handles on its line. */
export type Cubic = [Point, Point, Point, Point]

const commandPattern = /[MLHVCZ]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/giu

const lerp = (a: Point, b: Point, share: number): Point => ({x: a.x + (b.x - a.x) * share, y: a.y + (b.y - a.y) * share})
const line = (a: Point, b: Point): Cubic => [a, lerp(a, b, lineHandles[0]), lerp(a, b, lineHandles[1]), b]
export const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y)

/** Where a command's pen is, and where its subpath started (for a close). */
interface Pen {
  cursor: Point
  start: Point
}

/** One command with its numbers, drawn from `pen`: the cubic it adds, if any, and where the pen is after it. */
function drawCommand(command: string, values: readonly number[], pen: Pen): {cubic?: Cubic; pen: Pen} {
  const upper = command.toUpperCase()
  const relative = command !== upper
  const {cursor} = pen
  const at = (x = 0, y = 0): Point => (relative ? {x: cursor.x + x, y: cursor.y + y} : {x, y})
  const [a = 0, b = 0, c = 0, e = 0, f = 0, g = 0] = values
  if (upper === 'M') {
    const next = at(a, b)
    return {pen: {cursor: next, start: next}}
  }
  if (upper === 'C') {
    const next = at(f, g)
    return {cubic: [cursor, at(a, b), at(c, e), next], pen: {...pen, cursor: next}}
  }
  if (upper === 'Z') return {...(distance(cursor, pen.start) > 0 ? {cubic: line(cursor, pen.start)} : {}), pen: {...pen, cursor: pen.start}}
  const lines: Record<string, () => Point> = {
    L: () => at(a, b),
    H: () => ({x: relative ? cursor.x + a : a, y: cursor.y}),
    V: () => ({x: cursor.x, y: relative ? cursor.y + a : a}),
  }
  const next = lines[upper]?.()
  return next ? {cubic: line(cursor, next), pen: {...pen, cursor: next}} : {pen}
}

/**
 * A path's data as cubics, or undefined for a command this reads no shape from (arcs, quadratics, smooth curves): the
 * kit's routes draw only moves, lines and cubics. Relative commands are made absolute; a second move starts no new
 * route, since a route is one line.
 */
export function pathCubics(d: string): Cubic[] | undefined {
  const tokens = d.match(commandPattern) ?? []
  const cubics: Cubic[] = []
  let pen: Pen = {cursor: {x: 0, y: 0}, start: {x: 0, y: 0}}
  let command = ''
  let index = 0
  while (index < tokens.length) {
    const token = tokens[index] ?? ''
    if (/^[a-z]$/iu.test(token)) {
      command = token
      index++
    }
    const count = pathArguments[command.toUpperCase()]
    if (count === undefined) return undefined
    const drawn = drawCommand(command, tokens.slice(index, index + count).map(Number), pen)
    index += count
    if (drawn.cubic) cubics.push(drawn.cubic)
    pen = drawn.pen
    // Numbers after a move's first pair are lines; a close takes none, so the next token is a command.
    if (command === 'M') command = 'L'
    else if (command === 'm') command = 'l'
    else if (!count) break
  }
  return cubics
}
