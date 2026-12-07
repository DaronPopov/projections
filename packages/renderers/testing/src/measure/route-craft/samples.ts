// A route sampled along its length, in screen pixels.

/** A point on a route, in screen pixels, and how far along the route it is, in drawing units. */
export interface Sample {
  x: number
  y: number
  /** How far along the route, in its drawing units. */
  along: number
}

/** A route's samples, its length in drawing units, the screen pixels per drawing unit, and the step between samples. */
export interface Sampled {
  points: Sample[]
  total: number
  scale: number
  step: number
}

/** Points along a path every 0.5 to 2 drawing units, in screen pixels. */
export function samplesOf(path: SVGPathElement): Sampled | undefined {
  const matrix = path.getScreenCTM()
  if (!matrix) return undefined
  const total = path.getTotalLength()
  const scale = Math.hypot(matrix.a, matrix.b) || 1
  const step = Math.max(0.5, Math.min(2, total / 2000))
  const points: Sample[] = []
  for (let along = 0; ; along = Math.min(total, along + step)) {
    const local = path.getPointAtLength(along)
    const point = new DOMPoint(local.x, local.y).matrixTransform(matrix)
    points.push({x: point.x, y: point.y, along})
    if (along >= total) break
  }
  return {points, total, scale, step}
}

/** Each pair of neighbouring samples, in order. */
export function steps(points: readonly Sample[]): [Sample, Sample][] {
  const later = points.slice(1)
  return points.slice(0, -1).flatMap((a, index) => {
    const b = later[index]
    return b ? [[a, b] as [Sample, Sample]] : []
  })
}

/** The straight run before the route's end: back from the end until it strays from the line it ends on. */
export function straightRun({points, total, scale}: Sampled): number {
  const end = points.at(-1)
  const before = points.findLast(point => total - point.along >= 1) ?? points[0]
  if (!end || !before) return total
  const length = Math.hypot(end.x - before.x, end.y - before.y)
  if (length === 0) return total
  const direction = {x: (end.x - before.x) / length, y: (end.y - before.y) / length}
  const strays = points.findLast(point => Math.abs((point.x - end.x) * direction.y - (point.y - end.y) * direction.x) > 0.35 * scale)
  return strays ? total - strays.along : total
}
