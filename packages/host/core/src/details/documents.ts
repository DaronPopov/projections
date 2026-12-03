// PROTOTYPE: the details documents renderers send, by item ID, for the details surface. A real version keeps them in
// the projection's interaction state per side, as anchors are, and drops them when a frame is replaced.
import {useSyncExternalStore} from 'react'
import type {DetailsDocument} from '@githubnext/projections-renderer-sdk/protocol'

const documents = new Map<string, DetailsDocument>()
const listeners = new Set<() => void>()
let version = 0

export function setDetailsDocument(id: string, document: DetailsDocument | null): void {
  if (document) documents.set(id, document)
  else documents.delete(id)
  version++
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The document a renderer sent for an item, if any. */
export function useDetailsDocument(id: string | undefined): DetailsDocument | undefined {
  useSyncExternalStore(
    subscribe,
    () => version,
    () => version,
  )
  return id === undefined ? undefined : documents.get(id)
}
