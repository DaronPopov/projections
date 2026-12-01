import {isRecord, text} from './model.js'

/** The extraction-level facts the extractor records beside its entities. */
export interface SurfaceMetadata {
  /** The server's name and version, as it answered `initialize` (`serverInfo`). */
  server: string | undefined
  lspVersion: string | undefined
  /** The editor the extractor played. */
  client: string | undefined
  /** Standard methods the server registers but doesn't advertise. */
  unadvertised: string[]
}

export function metadataOf(metadata: unknown): SurfaceMetadata {
  const data = isRecord(metadata) ? metadata : {}
  const server = isRecord(data.server) ? data.server : {}
  const name = [text(server.name), text(server.version)].filter(part => part !== undefined).join(' ')
  return {
    server: name === '' ? undefined : name,
    lspVersion: text(data.lspVersion),
    client: text(data.client),
    unadvertised: Array.isArray(data.unadvertised)
      ? data.unadvertised.filter((method): method is string => typeof method === 'string')
      : [],
  }
}
