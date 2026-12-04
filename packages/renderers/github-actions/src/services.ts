// A job's service containers, as the extractor records them (`data.serviceContainers`).

/** What one service container runs: its image, the ports it maps and the variables it sets, as written. */
export interface ServiceContainer {
  image?: string
  ports: string[]
  env: [string, string][]
}

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : {}
const text = (value: unknown) => (typeof value === 'string' ? value : undefined)

/** Each service's container, by service name. */
export function serviceContainers(value: unknown): Record<string, ServiceContainer> {
  return Object.fromEntries(
    Object.entries(record(value)).map(([name, item]) => {
      const container = record(item)
      const image = text(container.image)
      const ports = Array.isArray(container.ports) ? container.ports.flatMap(port => text(port) ?? []) : []
      const env = Object.entries(record(container.env)).flatMap(([key, shown]) => {
        const written = text(shown)
        return written !== undefined ? [[key, written] as [string, string]] : []
      })
      return [name, {...(image !== undefined ? {image} : {}), ports, env}]
    }),
  )
}
