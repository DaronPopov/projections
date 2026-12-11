// The Changes scope as the shell hands it to a renderer: the host's scope with the parts the person opened, and for a
// canvas (`MountOptions.scope` `subset`) a model of only what it shows.
import {createContext, use, useCallback, useId, useLayoutEffect, useMemo, useRef, useState} from 'react'
import type {RendererClient} from '@githubnext/projections-renderer-sdk/client'
import type {FilterPayload} from '@githubnext/projections-renderer-sdk/protocol'
import type {ComparisonModel} from '../../model.js'
import {changesScope, isFold, scopedModel, type ChangesScope, type ScopeView} from '../../scope.js'
import {drawnBeyondScope, subsetContext} from '../../scope-context.js'
import type {DocumentModel} from './document.js'
import type {MountOptions} from './props.js'

const none: ReadonlySet<string> = new Set()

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
  const subsetLayout = options?.layout === 'subset'
  const more = options?.layout === 'subset' ? options.context : undefined
  const hostScope = useMemo(() => {
    const scope = changesScope(resolved, filter)
    if (!scope || !resolved || !subsetLayout) return scope
    // What the renderer needs to place the changes, beyond their endpoints and containers, each change's owner and the
    // containers of everything shown, so nothing laid out floats without its container: shown as context.
    const extra = subsetContext(resolved, scope, more, renderer)
    if (!extra.length) return scope
    return {changes: scope.changes, context: new Set([...scope.context, ...extra]), shown: new Set([...scope.shown, ...extra])}
  }, [resolved, filter, subsetLayout, more, renderer])
  const key = hostScope ? [...hostScope.shown].toSorted().join('\n') : ''
  // What the person opened since the host last changed the scope: items, and folds (which keep their place).
  const [opened, setOpened] = useState<{key: string; ids: ReadonlySet<string>}>({key, ids: none})
  const openedIds = opened.key === key ? opened.ids : none
  const subset = options?.layout === 'subset' ? (options.parts ?? 'omit') : undefined
  const scoped = useMemo(() => {
    if (!hostScope || !resolved) return undefined
    const items = [...openedIds].filter(id => !isFold(id))
    const shown = items.length ? new Set([...hostScope.shown, ...items]) : hostScope.shown
    const folds = new Set([...openedIds].filter(isFold))
    const narrowed = subset ? scopedModel(resolved, shown, subset, folds) : undefined
    const open = [...folds].flatMap(id => narrowed?.folds.get(id) ?? [])
    return {shown: open.length ? new Set([...shown, ...open]) : shown, narrowed}
  }, [hostScope, resolved, openedIds, subset])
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

/** Takes the items one list draws beyond the Changes scope (`useScopeKept`), `undefined` once it no longer draws them. */
export type ScopeKeptReporter = (part: string, ids: readonly string[] | undefined) => void

/** The shell's reporter of what lists draw beyond the Changes scope; absent outside a kit renderer. */
export const ScopeKeptContext = createContext<ScopeKeptReporter | undefined>(undefined)

/**
 * Reports the items this list draws that the Changes scope leaves out (`keptBeyondScope` of the entries its rows are
 * drawn from), so the host doesn't count them hidden. Only while the scope shows: under All nothing folds, and what the
 * list drew in the Changes scope stays reported until it unmounts. The kit's `DataTable` and `useFolds` report theirs; a
 * renderer folding with `foldList` itself calls it.
 */
export function useScopeKept(scope: Pick<ChangesScope, 'shown'> | undefined, ids: readonly string[]): void {
  const report = use(ScopeKeptContext)
  const part = useId()
  const key = scope ? ids.join('\n') : undefined
  useLayoutEffect(() => {
    if (report && key !== undefined) report(part, key ? key.split('\n') : [])
  }, [report, part, key])
  useLayoutEffect(() => () => report?.(part, undefined), [report, part])
}

/**
 * Tells the host what the renderer draws beyond the host's Changes scope, so the host doesn't count it as hidden: for a
 * `subset` renderer, `drawnBeyondScope` of the whole scope, whichever scope shows now; and what its lists keep drawn
 * between the changes (`useScopeKept`). Each client reports once, then only changes, in a microtask after the parts
 * report, before the paint is acknowledged: a renderer reconnecting on the same channel replaces what it reported
 * before, even with nothing.
 */
export function useScopeContextReport(
  client: RendererClient | undefined,
  resolved: ComparisonModel | undefined,
  options: MountOptions['scope'],
  renderer = '',
): ScopeKeptReporter {
  const subset = options?.layout === 'subset' ? options : undefined
  const named = subset?.context
  const parts = subset?.parts ?? 'omit'
  const context = useMemo(
    () => (subset && resolved ? drawnBeyondScope(resolved, parts, named, renderer) : []),
    [subset, resolved, parts, named, renderer],
  )
  const kept = useRef(new Map<string, readonly string[]>())
  const latest = useRef({client, context})
  const sent = useRef<{client: RendererClient; key: string}>(undefined)
  const pending = useRef(false)
  const flush = useCallback(() => {
    pending.current = false
    const {client: current, context: drawn} = latest.current
    if (!current) return
    const ids = [...new Set([...drawn, ...[...kept.current.values()].flat()])]
    const key = JSON.stringify(ids)
    if (sent.current?.client === current && sent.current.key === key) return
    sent.current = {client: current, key}
    current.scope(ids)
  }, [])
  const schedule = useCallback(() => {
    if (pending.current) return
    pending.current = true
    queueMicrotask(flush)
  }, [flush])
  useLayoutEffect(() => {
    latest.current = {client, context}
    schedule()
  }, [client, context, schedule])
  return useMemo<ScopeKeptReporter>(
    () => (part, ids) => {
      if (ids) kept.current.set(part, ids)
      else kept.current.delete(part)
      schedule()
    },
    [schedule],
  )
}
