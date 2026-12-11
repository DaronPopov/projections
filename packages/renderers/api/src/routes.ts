// A path prefix every route in a list shares, such as Rails' optional `(/locale/:locale)`, shown once on the list
// rather than on every row, where it uses up the room the rest of each path needs.
import type {Entity} from '@githubnext/projections-schemas'

/** A route's label: its verb, a space, and its path (`GET (/locale/:locale)/articles`). */
const ROUTE_LABEL = /^(\S+) ([/(]\S*)$/u

/**
 * The path prefix all of `routes` share, ending before a `/` each continues with, or none when any route's label
 * isn't a verb and path, there are fewer than two, or they share nothing but the root. Each route must go on past it
 * (`/pets` isn't shared by `GET /pets` and `GET /pets/{id}`, or one would read `GET /`), except past a prefix that is
 * one optional group (`(/locale/:locale)`), which a route may be alone: it is the root, `/`, without it. A prefix never
 * ends inside an optional group (`(/locale` of `(/locale/:locale)` and `(/locale/:region)`).
 */
export function sharedRoutePrefix(routes: readonly Entity[]): string | undefined {
  const paths = routes.flatMap(route => ROUTE_LABEL.exec(route.label)?.[2] ?? [])
  if (paths.length < 2 || paths.length < routes.length) return undefined
  const [first = '', ...rest] = paths
  let common = first
  for (const path of rest) {
    let length = 0
    while (length < common.length && length < path.length && common[length] === path[length]) length++
    common = common.slice(0, length)
  }
  // Only whole segments, outside any optional group: back to the last such `/` every path has after the prefix.
  for (let end = common.length; end > 0; end = common.lastIndexOf('/', end - 1)) {
    const prefix = common.slice(0, end)
    if (groupDepth(prefix) === 0 && paths.every(path => continues(path, prefix))) return prefix
  }
  return undefined
}

/** How many optional groups (`(` … `)`) are open at the end of a path's start: 0 outside them all. */
function groupDepth(text: string): number {
  let depth = 0
  for (const character of text) {
    if (character === '(') depth++
    else if (character === ')') depth = Math.max(0, depth - 1)
  }
  return depth
}

/** Whether a path is one optional group and nothing else (`(/locale/:locale)`), so all of it may be left out. */
function wholyOptional(path: string): boolean {
  if (!path.startsWith('(')) return false
  let depth = 0
  for (const [index, character] of Array.from(path).entries()) {
    if (character === '(') depth++
    else if (character === ')') depth--
    // The first group closes at the path's end, or the path goes on past it.
    if (depth === 0) return index === Array.from(path).length - 1
  }
  return false
}

/** Whether a path goes on past a prefix (`/` after it), or is that prefix alone when it is wholly optional. */
function continues(path: string, prefix: string): boolean {
  return path.startsWith(`${prefix}/`) || (path === prefix && wholyOptional(prefix))
}

/** A route's name without the prefix its list shows once: `GET (/locale/:locale)/articles` is `GET /articles`. */
export function withoutRoutePrefix(name: string, prefix: string | undefined): string {
  if (prefix === undefined) return name
  const match = ROUTE_LABEL.exec(name)
  const path = match?.[2]
  if (!match || path === undefined || !continues(path, prefix)) return name
  return `${match[1]} ${path.slice(prefix.length) || '/'}`
}

/**
 * A route's name in a list that shows `prefix` once, on its section (`withoutRoutePrefix`). A route outside it, which
 * only the revision the list doesn't show can have (a removed route, in the diff), is whole and says so, so it doesn't
 * read as one under the prefix: `GET /resource0 (not under /api)` beside `/api/resource0`, which the list writes
 * `GET /resource0`.
 */
export function routeNameUnder(name: string, prefix: string | undefined): string {
  const relative = withoutRoutePrefix(name, prefix)
  return relative === name && prefix !== undefined && ROUTE_LABEL.test(name) ? `${name} (not under ${prefix})` : relative
}
