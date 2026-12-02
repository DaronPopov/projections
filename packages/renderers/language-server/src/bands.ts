import type {Band, Message} from './model.js'

/** The namespace a method belongs to: its first segment, or `lifecycle` for `initialize`, `shutdown` and the like. */
export function namespaceOf(method: string): string {
  const slash = method.indexOf('/')
  return slash < 0 ? 'lifecycle' : method.slice(0, slash)
}

/** Who starts a message, and whether it waits for an answer. */
export type Flow = 'editorAsks' | 'editorTells' | 'both' | 'serverTells' | 'serverAsks'

export const flows: readonly Flow[] = ['editorAsks', 'editorTells', 'both', 'serverTells', 'serverAsks']

export function flowOf(message: Message): Flow {
  if (message.direction === 'both') return 'both'
  if (message.direction === 'toServer') return message.kind === 'request' ? 'editorAsks' : 'editorTells'
  return message.kind === 'request' ? 'serverAsks' : 'serverTells'
}

/** A band's messages by who starts them, in flow order, each run in method order. */
export function flowGroups(band: Band): {flow: Flow; messages: Message[]}[] {
  return flows
    .map(flow => ({flow, messages: band.messages.filter(message => flowOf(message) === flow)}))
    .filter(group => group.messages.length > 0)
}

/** A method's name within its band: without the namespace the band's title already says. */
export function shortName(band: Band, method: string): string {
  if (band.declared) return method
  const prefix = `${band.namespace}/`
  return method.startsWith(prefix) && method.length > prefix.length ? method.slice(prefix.length) : method
}

const standardOrder = ['lifecycle', 'textDocument', 'workspace', 'window', 'notebookDocument']

function compareBands(a: Band, b: Band): number {
  if (a.custom !== b.custom) return a.custom ? -1 : 1
  if (a.custom) return b.messages.length - a.messages.length || a.namespace.localeCompare(b.namespace)
  const rank = (band: Band) => {
    if (band.namespace === '$') return standardOrder.length + 1
    const index = standardOrder.indexOf(band.namespace)
    return index < 0 ? standardOrder.length : index
  }
  return rank(a) - rank(b) || a.namespace.localeCompare(b.namespace)
}

/**
 * Messages in bands: by the feature the projection declares for a method, else by its namespace; each band in flow
 * order. The server's own bands come first, largest first, then standard LSP.
 */
export function bandsOf(messages: readonly Message[]): Band[] {
  const bands = new Map<string, Band>()
  for (const message of messages) {
    const declared = message.feature !== undefined
    const namespace = message.feature ?? namespaceOf(message.method)
    const key = `${declared ? 'feature' : 'namespace'}:${namespace}`
    let band = bands.get(key)
    if (!band) {
      const title = declared || namespace === 'lifecycle' ? namespace : `${namespace}/`
      band = {id: `band:${key}`, namespace, title, declared, custom: false, messages: []}
      bands.set(key, band)
    }
    band.messages.push(message)
    if (!message.standard) band.custom = true
  }
  for (const band of bands.values()) {
    band.messages = band.messages.toSorted(
      (a, b) => flows.indexOf(flowOf(a)) - flows.indexOf(flowOf(b)) || a.method.localeCompare(b.method),
    )
  }
  return [...bands.values()].toSorted(compareBands)
}
