import type {RouteMeasurement, RouteShape} from '../types.js'
import {effectiveOpacity, type OpacityCache} from './opacity.js'
import {routeCraft, strokeOf} from './route-craft.js'
import {shownOpacity} from './route-craft/constants.js'
import {routeShapeOf} from './route-shape.js'

/**
 * The shape of each routed link's drawn line (see `routeShapeOf`), read from its path data: those whose shape breaks
 * the kit's. A link fading in or out is passed by.
 */
function routeShapes(root: Element): RouteShape[] {
  const cache: OpacityCache = new Map()
  return [...root.querySelectorAll('[data-projections-route]')].flatMap(link => {
    if (effectiveOpacity(link, cache) <= shownOpacity) return []
    const path = strokeOf(link, cache)
    const d = path?.getAttribute('d') ?? pointsPath(path)
    if (!d) return []
    const id =
      link.getAttribute('data-entity-id') ?? link.getAttribute('data-edge-key') ?? link.getAttribute('data-graph-synthetic') ?? 'a link'
    return routeShapeOf(id, d) ?? []
  })
}

/** A line or polyline's points as path data, so its shape reads the same as a path's. */
function pointsPath(shape: SVGGeometryElement | undefined): string | undefined {
  if (shape instanceof SVGLineElement) {
    return `M${shape.x1.baseVal.value},${shape.y1.baseVal.value} L${shape.x2.baseVal.value},${shape.y2.baseVal.value}`
  }
  if (shape instanceof SVGPolylineElement) {
    const points = [...shape.points].map(point => `${point.x},${point.y}`)
    return points.length ? `M${points.join(' L')}` : undefined
  }
  return undefined
}

/**
 * The routed links a renderer marks (`data-projections-route`): how many go around the cards, and each that had to
 * cross some (`crossing`), with the IDs of the cards it crosses (`data-projections-route-crosses`), those that crowd
 * their arrowhead or a boundary round cards (`craft`, see `routeCraft`) and those whose shape breaks the kit's
 * (`shape`, see `routeShapeOf`).
 */
export function linkRoutes(root: Element = document.body): RouteMeasurement {
  const routed = [...root.querySelectorAll('[data-projections-route]')]
  return {
    count: routed.length,
    crossing: routed
      .filter(element => element.getAttribute('data-projections-route') === 'crossing')
      .map(element => ({
        id: element.getAttribute('data-entity-id') ?? element.getAttribute('data-edge-key') ?? element.tagName.toLowerCase(),
        crosses: (element.getAttribute('data-projections-route-crosses') ?? '').split(' ').filter(Boolean),
      })),
    craft: routeCraft(root),
    shape: routeShapes(root),
  }
}
