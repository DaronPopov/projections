// Shared by the viewer specs: the header that drives a viewer's control endpoints (`TOKEN/control/…`). Its URL only
// shows the viewer; driving it takes the control key, which only the viewer's record in the per-user cache holds, as
// the CLI reads it.
import {readdirSync, readFileSync} from 'node:fs'
import {join} from 'node:path'

/** The `Authorization` header with the control key of the one viewer recorded in `cache` (`PROJECTIONS_CACHE_DIR`). */
export function controlHeaders(cache: string): {authorization: string} {
  const views = join(cache, 'views')
  const [name, ...others] = readdirSync(views).filter(each => each.endsWith('.json') && !each.endsWith('.address.json'))
  if (name === undefined || others.length > 0) throw new Error(`expected one viewer record in ${views}`)
  const record: unknown = JSON.parse(readFileSync(join(views, name), 'utf8'))
  const control = typeof record === 'object' && record !== null && 'control' in record ? record.control : undefined
  if (typeof control !== 'string') throw new TypeError('the viewer record has no control key')
  return {authorization: `Bearer ${control}`}
}
