import type {ProjectionController} from '@githubnext/projections-host'

/**
 * The presented view's controller, for the Inspector's handle (`use-inspector-handle`): the view hands it over through its
 * `controllerRef` (a callback ref, `set`) on every render, and its readers subscribe. Only a new controller notifies,
 * so the view re-rendering never re-renders the Inspector.
 */
export interface ControllerStore {
  set: (controller: ProjectionController | null) => void
  subscribe: (listener: () => void) => () => void
  get: () => ProjectionController | null
}

export function createControllerStore(): ControllerStore {
  let current: ProjectionController | null = null
  const listeners = new Set<() => void>()
  return {
    set(controller) {
      if (controller === current) return
      current = controller
      // A ref is cleared before each new handle; only the handle is news. An unmounted view is noticed on the
      // Inspector's next render, which the change that unmounted it causes.
      if (controller) for (const listener of listeners) listener()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    get: () => current,
  }
}
