// Edge labels (design study, #739): the kit's edge label rule on the dependency injection diff's links.
import {edgeLabelStudy, labelRoutes, pathSpline, relationshipLines, type RoutedEdge} from '@githubnext/projections-renderer-kit'
import type {RendererProps} from '@githubnext/projections-renderer-kit/react'
import type {accepts} from './accepts.js'
import type {DiLinkFrame} from './transition.js'

/** A link's kind in words, for edge labels, read along its arrow. */
function linkKind(link: {alias: boolean; resolution: boolean}): string {
  if (link.alias) return 'alias of'
  return link.resolution ? 'resolves at runtime' : 'depends on'
}

/** Edge labels (design study, the kit's `labelRoutes`) for the links as routed, and how present each label is. */
export function linkLabels(
  links: readonly DiLinkFrame[],
  routes: ReadonlyMap<string, {d: string}>,
  boxes: ReadonlyMap<string, {x: number; y: number; width: number; height: number}>,
  model: RendererProps<typeof accepts>['model'],
) {
  const rows = new Map(model.relationships.map(row => [row.id, row]))
  const edges: RoutedEdge[] = links.flatMap(link => {
    const route = pathSpline(routes.get(link.key)?.d ?? '')
    if (!route) return []
    const row = rows.get(link.id)
    const change = link.status === 'modified' || link.status === 'added' || link.status === 'removed' ? link.status : 'unchanged'
    return [
      {
        key: link.key,
        fromId: link.fromId,
        toId: link.toId,
        kind: linkKind(link),
        kinds: [linkKind(link)],
        change,
        fields: change === 'modified' && row ? relationshipLines(row) : undefined,
        route,
      },
    ]
  })
  const opacity = new Map(links.map(link => [link.key, link.opacity]))
  return {
    ...labelRoutes(edges, edgeLabelStudy(), [...boxes.values()], {comparing: true, nameOf: kind => kind}),
    /** Each label fades with its link. */
    opacityOf: (key: string) => opacity.get(key) ?? 1,
  }
}
