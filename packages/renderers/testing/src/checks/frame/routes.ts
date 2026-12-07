// The checks that routed links go around the cards (or report the ones that can't), and keep clear of the boundaries
// round cards with room for their arrowheads.
import type {RouteCraft, RouteMeasurement, StageSubject} from '../../types.js'
import {routeCraftLimits} from '../../measure/route-craft.js'
import type {CheckDriver} from '../catalog.js'
import {Skip, limit, primaryMode, type Checks, type Settings} from '../support.js'

/** The link routes in the diff, when the subject has one, and at the end of the animation. */
async function measured(
  driver: CheckDriver,
  subject: StageSubject,
  {modes}: Settings,
): Promise<{where: string; routes: RouteMeasurement}[]> {
  const views =
    subject.mode === 'comparison' && modes.includes('diff')
      ? [
          {where: 'In the diff', options: {progress: 1, comparisonMode: 'diff' as const}},
          {where: 'At the end', options: {progress: 1, ...primaryMode(subject, modes)}},
        ]
      : [{where: 'At the end', options: {progress: 1, ...primaryMode(subject, modes)}}]
  const out: {where: string; routes: RouteMeasurement}[] = []
  for (const {where, options} of views) {
    await driver.load(subject, options)
    await driver.measure('settle')
    const routes = await driver.measure<RouteMeasurement | undefined>('routes')
    if (!routes) throw new Skip("The probe doesn't measure link routes (the 'routes' call).")
    out.push({where, routes})
  }
  if (!out.some(({routes}) => routes.count)) throw new Skip('The renderer routes no links between cards (data-projections-route).')
  return out
}

const names = (list: readonly string[]) => [...new Set(list)].join(', ')

/** What a link falls short on, one line each. */
function craftLines(where: string, link: RouteCraft): string[] {
  const lines: string[] = []
  const {approach, headRoom, along, corner} = routeCraftLimits
  if (link.approach !== undefined) {
    lines.push(
      `${where}, ${link.id} bends ${link.approach}px behind its arrowhead: run straight at least ${approach}px into the head (the kit's routes end with \`arrowHeadLeadIn\`)`,
    )
  }
  if (link.crowded !== undefined && link.crowded.length > 0) {
    lines.push(
      `${where}, ${link.id} crosses the outline of ${names(link.crowded)} less than ${headRoom}px behind its arrowhead: pad the boundary so the head and its straight run fit inside it (the kit's \`boundaryPadding\`)`,
    )
  }
  for (const {boundary, length} of link.along ?? []) {
    lines.push(
      `${where}, ${link.id} runs along the outline of ${boundary} for ${length}px (more than ${along}px): keep routes a gutter off boundary outlines (the kit's \`boundaryGutter\`), crossing them only to enter or leave`,
    )
  }
  if (link.corners !== undefined && link.corners.length > 0) {
    lines.push(
      `${where}, ${link.id} crosses the outline of ${names(link.corners)} within ${corner}px of a corner: cross an outline square to it, away from its corners`,
    )
  }
  if (link.headings !== undefined && link.headings.length > 0) {
    lines.push(`${where}, ${link.id} crosses the heading of ${names(link.headings)}: route round a boundary's heading, never over it`)
  }
  if (link.through !== undefined && link.through.length > 0) {
    lines.push(
      `${where}, ${link.id} passes through ${names(link.through)}, which holds neither of its ends: route through the gaps between boundaries`,
    )
  }
  return lines
}

export const routeChecks: Pick<Checks, 'link-routes' | 'link-craft'> = {
  async 'link-routes'(driver, subject, settings) {
    const failures: string[] = []
    for (const {where, routes} of await measured(driver, subject, settings)) {
      for (const link of routes.crossing) {
        failures.push(
          `${where}, no route around the cards exists for ${link.id}: it is drawn across ${link.crosses.join(', ') || 'a card'}, the way that overlaps them least.`,
        )
      }
    }
    return failures.slice(0, limit)
  },

  async 'link-craft'(driver, subject, settings) {
    const failures: string[] = []
    for (const {where, routes} of await measured(driver, subject, settings)) {
      for (const link of routes.craft ?? []) failures.push(...craftLines(where, link))
    }
    return failures.length > limit ? [...failures.slice(0, limit), `… and ${failures.length - limit} more.`] : failures
  },
}
