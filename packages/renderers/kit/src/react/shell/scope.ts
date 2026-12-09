// The Changes scope as the shell hands it to a renderer: the host's scope with the parts the person opened, and for a
// canvas (`MountOptions.scope` `subset`) a model of only what it shows.
import {useCallback, useEffect, useMemo, useRef, useState} from 'react'
import type {RendererClient} from '@githubnext/projections-renderer-sdk/client'
import type {FilterPayload} from '@githubnext/projections-renderer-sdk/protocol'
import type {ComparisonModel} from '../../model.js'
import {changesScope, isFold, scopedModel, type ScopeView} from '../../scope.js'
import {drawnBeyondScope, subsetContext} from '../../scope-context.js'
import type {NeighbourGroup} from '../../scope-neighbourhood.js'
import type {DocumentModel} from './document.js'
import type {MountOptions} from './props.js'

const none: ReadonlySet<string> = new Set()
const noGroups: ReadonlyMap<string, NeighbourGroup> = new Map()

/**
 * The renderer's `scope` and the document it presents: the host's Changes scope (`changesScope`) with what the person
 * opened since the host last changed it, and for a `subset` renderer the document narrowed to it (`scopedModel`), so
 * its timeline steps through only what is shown.
 */
export function useScopeView(
  resolved: ComparisonModel | undefined,
  filter: FilterPayload | undefined,
  document: DocumentModel | undefined,
  options: MountOptions['scope'],
  renderer = '',
): {scope: ScopeView | undefined; document: DocumentModel | undefined} {
  const subset = options?.layout === 'subset' ? options : undefined
  const subsetLayout = subset !== undefined
  const more = subset?.context
  const parts = subset ? (subset.parts ?? 'omit') : undefined
  const grouping = subset?.groups === true
  const hostScope = useMemo(() => {
    const scope = changesScope(resolved, filter)
    if (!scope || !resolved || !subsetLayout) return scope && {...scope, groups: noGroups}
    // What the renderer needs to place the changes, beyond their endpoints and containers: what it names, each change's
    // owner and the containers of everything shown, so nothing laid out floats without its container, and what keeps
    // every card connected that All connects (`connectingContext`): shown as context.
    const {ids, groups} = subsetContext(resolved, scope, more, renderer, parts, grouping)
    if (!ids.length && !groups.size) return {...scope, groups: noGroups}
    return {changes: scope.changes, context: new Set([...scope.context, ...ids]), shown: new Set([...scope.shown, ...ids]), groups}
  }, [resolved, filter, subsetLayout, more, renderer, parts, grouping])
  const key = hostScope ? [...hostScope.shown].toSorted().join('\n') : ''
  // What the person opened since the host last changed the scope: items, and folds (which keep their place).
  const [opened, setOpened] = useState<{key: string; ids: ReadonlySet<string>}>({key, ids: none})
  const openedIds = opened.key === key ? opened.ids : none
  const scoped = useMemo(() => {
    if (!hostScope || !resolved) return undefined
    const items = [...openedIds].filter(id => !isFold(id))
    const shown = items.length ? new Set([...hostScope.shown, ...items]) : hostScope.shown
    const folds = new Set([...openedIds].filter(isFold))
    const narrowed = parts ? scopedModel(resolved, shown, parts, folds, hostScope.groups) : undefined
    const open = [...folds].flatMap(id => narrowed?.folds.get(id) ?? [])
    return {shown: open.length ? new Set([...shown, ...open]) : shown, narrowed}
  }, [hostScope, resolved, openedIds, parts])
  const change = useCallback(
    (ids: Iterable<string>, add: boolean) =>
      setOpened(previous => {
        const next = new Set(previous.key === key ? previous.ids : none)
        for (const id of ids) {
          if (add) next.add(id)
          else next.delete(id)
        }
        return {key, ids: next}
      }),
    [key],
  )
  const expand = useCallback((ids: Iterable<string>) => change(ids, true), [change])
  const collapse = useCallback((ids: Iterable<string>) => change(ids, false), [change])
  const scope = useMemo<ScopeView | undefined>(
    () => (hostScope && scoped && resolved ? {...hostScope, shown: scoped.shown, all: resolved, expand, collapse} : undefined),
    [hostScope, scoped, resolved, expand, collapse],
  )
  const narrowed = scoped?.narrowed?.model
  const shownDocument = useMemo(
    () => (document && narrowed && !(document.model instanceof Error) ? {...document, model: narrowed} : document),
    [document, narrowed],
  )
  return {scope, document: shownDocument}
}

/**
 * Tells the host what a `subset` renderer draws beyond the host's Changes scope (`drawnBeyondScope` of the whole scope,
 * whichever scope shows now), so the host doesn't count it as hidden; any other renderer draws nothing beyond it. Each
 * client reports once, then only changes: a renderer reconnecting on the same channel replaces what it reported before,
 * even with nothing.
 */
export function useScopeContextReport(
  client: RendererClient | undefined,
  resolved: ComparisonModel | undefined,
  options: MountOptions['scope'],
  renderer = '',
): void {
  const subset = options?.layout === 'subset' ? options : undefined
  const named = subset?.context
  const parts = subset?.parts ?? 'omit'
  const grouping = subset?.groups === true
  const context = useMemo(
    () => (subset && resolved ? drawnBeyondScope(resolved, parts, named, renderer, grouping) : []),
    [subset, resolved, parts, named, renderer, grouping],
  )
  const sent = useRef<{client: RendererClient; key: string}>(undefined)
  useEffect(() => {
    if (!client) return
    const key = JSON.stringify(context)
    if (sent.current?.client === client && sent.current.key === key) return
    sent.current = {client, key}
    client.scope(context)
  }, [client, context])
}
