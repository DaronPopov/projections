import type {Band, Message} from './model.js'

/** The namespace a method belongs to: its first segment, or `lifecycle` for `initialize`, `shutdown` and the like. */
export function namespaceOf(method: string): string {
  const slash = method.indexOf('/')
  return slash < 0 ? 'lifecycle' : method.slice(0, slash)
}

/** Requests to the server, then its notifications, both ways, then what the server sends: the conversation's flow. */
function flowRank(message: Message): number {
  if (message.direction === 'toServer') return message.kind === 'request' ? 0 : 1
  if (message.direction === 'both') return 2
  return message.kind === 'notification' ? 3 : 4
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

/** Messages in bands by namespace, each in flow order: the server's own bands first, largest first, then standard LSP. */
export function bandsOf(messages: readonly Message[]): Band[] {
  const bands = new Map<string, Band>()
  for (const message of messages) {
    const namespace = namespaceOf(message.method)
    let band = bands.get(namespace)
    if (!band) {
      band = {
        id: `band:${namespace}`,
        namespace,
        title: namespace === 'lifecycle' ? 'lifecycle' : `${namespace}/`,
        custom: false,
        messages: [],
      }
      bands.set(namespace, band)
    }
    band.messages.push(message)
    if (!message.standard) band.custom = true
  }
  for (const band of bands.values()) {
    band.messages = band.messages.toSorted((a, b) => flowRank(a) - flowRank(b) || a.method.localeCompare(b.method))
  }
  return [...bands.values()].toSorted(compareBands)
}
