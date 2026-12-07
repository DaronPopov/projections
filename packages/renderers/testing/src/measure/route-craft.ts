// How routed links meet the boundaries round cards, and the room behind their arrowheads (probe call `routes`).
import type {RouteCraft} from '../types.js'
import {effectiveOpacity, type OpacityCache} from './opacity.js'
import {boundaryOf, crossesHeading, crossings, longestAlong, passesThrough, type Boundary} from './route-craft/boundaries.js'
import {routeCraftLimits} from './route-craft/limits.js'
import {samplesOf, straightRun} from './route-craft/samples.js'

export {routeCraftLimits}

/** Whether a stroke paints nothing: none, transparent, or zero wide or opaque. */
function unpainted(style: CSSStyleDeclaration): boolean {
  return (
    style.stroke === 'none' ||
    style.stroke === 'transparent' ||
    /rgba\([^)]*,\s*0\)/u.test(style.stroke) ||
    Number.parseFloat(style.strokeOpacity) === 0 ||
    Number.parseFloat(style.strokeWidth) === 0
  )
}

/** The visible stroke a routed link draws: itself, or the longest stroked path inside it. */
function strokeOf(element: Element): SVGPathElement | undefined {
  const paths = element instanceof SVGPathElement ? [element] : [...element.querySelectorAll<SVGPathElement>('path')]
  let best: SVGPathElement | undefined,
    length = 0
  for (const path of paths) {
    if (unpainted(getComputedStyle(path))) continue
    const total = path.getTotalLength()
    if (total > length) [best, length] = [path, total]
  }
  return best
}

/** What one link falls short on against the boundaries, or undefined when nothing. */
function linkCraft(id: string, path: SVGPathElement, boundaries: readonly Boundary[]): RouteCraft | undefined {
  const sampled = samplesOf(path)
  if (!sampled || sampled.total * sampled.scale < 4) return undefined
  const report: RouteCraft = {id}
  const straight = straightRun(sampled)
  if (straight < routeCraftLimits.approach - 0.25) report.approach = Math.round(straight * 10) / 10
  const add = (key: 'crowded' | 'corners' | 'headings' | 'through', name: string) => {
    report[key] = [...(report[key] ?? []), name]
  }
  for (const boundary of boundaries) {
    const {outline, name} = boundary
    const {crowded, corner} = crossings(sampled, outline)
    if (crowded) add('crowded', name)
    if (corner) add('corners', name)
    const along = longestAlong(sampled, outline)
    if (along > routeCraftLimits.along) report.along = [...(report.along ?? []), {boundary: name, length: Math.round(along)}]
    if (crossesHeading(sampled, boundary)) add('headings', name)
    if (passesThrough(sampled, outline)) add('through', name)
  }
  return Object.keys(report).length > 1 ? report : undefined
}

/**
 * How each routed link (`data-projections-route`) meets the boundaries round cards (`data-projections-surface="group"`)
 * and the room behind its arrowhead: the straight run of shaft before its end, a boundary's outline crossed right
 * behind the head, runs along an outline, crossings at an outline's corner, text the boundary draws of its own (its
 * heading) crossed, and boundaries passed through that hold neither of its ends. Only links with something to report
 * are listed. Lengths are in the route's drawing units.
 */
export function routeCraft(root: Element = document.body): RouteCraft[] {
  const cache: OpacityCache = new Map()
  const boundaries = [...root.querySelectorAll('[data-projections-surface="group"]')]
    .filter(element => effectiveOpacity(element, cache) > 0.5)
    .flatMap(element => boundaryOf(element) ?? [])
  const found: RouteCraft[] = []
  for (const link of root.querySelectorAll('[data-projections-route]')) {
    if (effectiveOpacity(link, cache) <= 0.5) continue
    const path = strokeOf(link)
    if (!path) continue
    const id =
      link.getAttribute('data-entity-id') ?? link.getAttribute('data-edge-key') ?? link.getAttribute('data-graph-synthetic') ?? 'a link'
    const report = linkCraft(id, path, boundaries)
    if (report) found.push(report)
  }
  return found
}
