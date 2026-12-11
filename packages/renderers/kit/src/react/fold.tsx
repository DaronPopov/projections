// The Changes scope's folds: a run of items a list doesn't show, drawn as one row that expands in place.
import {useCallback, useState, createElement, type ElementType} from 'react'
import {ChevronsDownUp, ChevronsUpDown} from 'lucide'
import {foldList, keptBeyondScope, type ChangesScope, type Folded} from '../scope.js'
import {useScopeKept} from './shell/scope.js'
import {surfaceMark} from '../surfaces.js'
import {listedMark} from '../counts.js'
import {useDrawnItem} from './drawn-report.js'
import {keyed} from '@githubnext/projections-renderer-sdk/presentation'
import {entityAliasesAttribute} from '@githubnext/projections-renderer-sdk/interactions'

/** Which folds the person opened (`useFoldState`), until the scope's shown items change, and how to open or close one. */
export interface FoldState {
  folds: ReadonlySet<string>
  expand: (key: string) => void
  collapse: (key: string) => void
}

/**
 * Which of a list's folds the person opened, kept until the Changes scope's shown items change: for a list folded in
 * parts (`foldList` on each, as a table folds each group of its rows), whose folds share one state. `useFolds` folds a
 * whole list with it.
 */
export function useFoldState(scope: ChangesScope | undefined): FoldState {
  const shownKey = scope ? [...scope.shown].toSorted().join('\n') : ''
  const [expanded, setExpanded] = useState<{key: string; folds: ReadonlySet<string>}>({key: shownKey, folds: new Set()})
  const folds = expanded.key === shownKey ? expanded.folds : new Set<string>()
  const toggle = useCallback(
    (fold: string, open: boolean) =>
      setExpanded(previous => {
        const next = new Set(previous.key === shownKey ? previous.folds : [])
        if (open) next.add(fold)
        else next.delete(fold)
        return {key: shownKey, folds: next}
      }),
    [shownKey],
  )
  const expand = useCallback((fold: string) => toggle(fold, true), [toggle])
  const collapse = useCallback((fold: string) => toggle(fold, false), [toggle])
  return {folds, expand, collapse}
}

/**
 * Folds a list for the Changes scope (`foldList`) and keeps which folds the person expanded, until the scope's shown
 * items change. Without a scope every item is listed. A renderer that folds with it declares `capabilities:
 * {changesScope: true}`, so the host opens comparisons on the Changes scope. It reports a lone item it keeps drawn between
 * shown ones (`useScopeKept`), which the host then doesn't count as hidden.
 */
export function useFolds<T>(
  items: readonly T[],
  idOf: (item: T) => string,
  scope: ChangesScope | undefined,
): {entries: Folded<T>[]; expand: (key: string) => void; collapse: (key: string) => void} {
  const {folds, expand, collapse} = useFoldState(scope)
  const entries = foldList(items, idOf, scope?.shown, folds)
  // A lone item kept between two shown ones is drawn, so the host doesn't count it hidden.
  useScopeKept(scope, scope ? keptBeyondScope(entries, idOf, scope.shown) : [])
  return {entries, expand, collapse}
}

/**
 * A fold: "12 unchanged declarations", a button that opens the run in place; `open`, "Hide 12 unchanged declarations"
 * above the opened run, which folds it again. `as` sets its element (`div` by default, `tr` or `li` in tables and lists;
 * a `tr` puts the button in one cell spanning `columns`). Given an `id`, the fold is an item the host sees, and while
 * closed it presents the items it folds (`presents`, in `data-entity-aliases`), so the host's selection, hover and
 * filter of one find it. It is a kit band (`surfaceMark`), so the renderer checks see it as one of the kit's primitives,
 * however it spans its list or grid.
 */
export function Fold({
  count,
  noun,
  open = false,
  onToggle,
  as: Element = 'div',
  columns,
  className,
  id,
  presents,
}: {
  count: number
  /**
   * The bare plural noun for the folded items, for example `declarations`. The fold adds "unchanged" itself: passing
   * `unchanged declarations` would read "12 unchanged unchanged declarations".
   */
  noun: string
  /** Whether the run is open, its items listed after the fold. */
  open?: boolean | undefined
  onToggle: () => void
  as?: ElementType
  columns?: number
  className?: string
  /** The fold's own `data-entity-id`, when it presents the items it folds to the host. */
  id?: string | undefined
  /** The IDs of the items it folds, presented while it is closed (with `id`). */
  presents?: readonly string[] | undefined
}) {
  // Closed, it is one thing drawn in the place of the run it folds; open, its items are, and it is their control.
  useDrawnItem(false, !open)
  warnUnchangedNoun(noun)
  const label = `${open ? 'Hide ' : ''}${count.toLocaleString()} unchanged ${noun}`
  const button = (
    <button type="button" className="pk-fold-button" onClick={onToggle} aria-expanded={open} title={open ? label : `Show ${label}`}>
      <FoldGlyph open={open} />
      <span className="pk-fold-label">{label}</span>
    </button>
  )
  return (
    <Element
      className={`pk-fold${className ? ` ${className}` : ''}`}
      data-fold={open ? 'open' : 'closed'}
      {...surfaceMark('band')}
      {...listedMark(open ? 0 : count)}
      {...(id === undefined ? {} : {'data-entity-id': id, 'data-projections-action': ''})}
      {...(id === undefined || open || presents === undefined || presents.length === 0
        ? {}
        : {[entityAliasesAttribute]: JSON.stringify(presents)})}
    >
      {Element === 'tr' ? <td colSpan={columns}>{button}</td> : button}
    </Element>
  )
}

/**
 * The fold's glyph: chevrons pointing apart (Lucide's `chevrons-up-down`), the run opens both ways; open, chevrons
 * pointing together (`chevrons-down-up`).
 */
export function FoldGlyph({open}: {open: boolean}) {
  return (
    <svg
      className="pk-fold-icon"
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {keyed(open ? ChevronsDownUp : ChevronsUpDown, ([tag, attributes]) => `${tag}${JSON.stringify(attributes)}`).map(
        ([key, [tag, attributes]]) => createElement(tag, {key, ...attributes}),
      )}
    </svg>
  )
}

const warned = new Set<string>()
/** Warns once per noun that already starts with "unchanged", since the fold adds it itself. */
function warnUnchangedNoun(noun: string) {
  if (!/^unchanged\b/iu.test(noun.trim()) || warned.has(noun)) return
  warned.add(noun)
  // eslint-disable-next-line no-console -- a renderer author's mistake the page would otherwise only show as doubled words
  console.warn(`Fold: noun "${noun}" starts with "unchanged", which the fold adds itself; pass the bare noun.`)
}
