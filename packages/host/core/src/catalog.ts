import type {RendererBundle} from '@githubnext/projections-schemas'
import {loadRendererCatalog, type RendererEntry, type RendererResolution} from './registry.js'

/**
 * Result of loading a renderer catalog: either the loaded renderers, or the failure reason with a `retry` callback.
 * A failed load is distinct from an empty catalog, so hosts can report the load error instead of claiming no renderer
 * exists for a schema.
 */
export type RendererCatalogResult =
  | {readonly renderers: readonly RendererEntry[]}
  | {readonly failure: string; readonly retry: () => Promise<RendererCatalogResult>}

/**
 * Shared loader for the built-in renderer catalog. Concurrent callers share the in-flight request; a successful load
 * is cached, while a failure clears the pending state once settled so a later `load()` or `retry()` tries again
 * instead of sticking for the rest of the session.
 */
export interface RendererCatalog {
  load: () => Promise<RendererCatalogResult>
  /** The renderers, once a load has succeeded. */
  readonly loaded: readonly RendererEntry[] | undefined
  /**
   * Calls `listener` with the renderers when a load succeeds, whoever asked for it, so every view showing a failure
   * recovers when one retries. Returns the unsubscribe.
   */
  subscribe: (listener: (renderers: readonly RendererEntry[]) => void) => () => void
}

/**
 * Create a `RendererCatalog` backed by `loadRendererCatalog` options, or by a custom loader function for hosts that
 * prepare entries themselves (such as Blob documents using the page's nonce).
 */
export function rendererCatalog(
  source: Parameters<typeof loadRendererCatalog>[0] | (() => Promise<readonly RendererEntry[]>),
): RendererCatalog {
  const request = typeof source === 'function' ? source : () => loadRendererCatalog(source)
  let pending: Promise<RendererCatalogResult> | undefined
  let loaded: readonly RendererEntry[] | undefined
  const listeners = new Set<(renderers: readonly RendererEntry[]) => void>()
  const catalog: RendererCatalog = {
    load() {
      if (loaded) return Promise.resolve({renderers: loaded})
      // Inside the chain, so a request that throws before it returns a promise fails like one that rejects.
      pending ??= Promise.resolve()
        .then(request)
        .then(
          renderers => {
            loaded = renderers
            for (const listener of listeners) listener(renderers)
            return {renderers}
          },
          (error: unknown) => {
            pending = undefined
            return {failure: error instanceof Error ? error.message : String(error), retry: () => catalog.load()}
          },
        )
      return pending
    },
    get loaded() {
      return loaded
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
  return catalog
}

/** Build the fallback notice shown for a projection when the renderer catalog fails to load. */
export function catalogFailureNotice(failure: string): string {
  let reason = failure.trimEnd()
  while (reason.endsWith('.')) reason = reason.slice(0, -1).trimEnd()
  return `The renderers couldn't load (${reason}). Showing the built-in table view.`
}

/** Return the loaded renderers from `result`, or an empty list if loading failed. */
export function catalogRenderers(result: RendererCatalogResult): readonly RendererEntry[] {
  return 'renderers' in result ? result.renderers : []
}

/**
 * Replace `resolution`'s notice with the catalog `failure` when a built-in renderer failed to resolve because the
 * catalog couldn't load, rather than because no renderer exists.
 */
export function withCatalogFailure(
  resolution: RendererResolution,
  requested: string | RendererBundle,
  failure: string | undefined,
): RendererResolution {
  return failure !== undefined && !resolution.renderer && typeof requested === 'string'
    ? {notice: catalogFailureNotice(failure)}
    : resolution
}
