// The stage's measurements: the size each card draws at, and the room kept clear of what the host lays over it.
import {useLayoutEffect, useMemo, useState, type CSSProperties, type RefObject} from 'react'
import {useStageCover, useStageInsetBottom, useStageInsetTop} from '@githubnext/projections-renderer-kit/react'

/** Inline styles that may set custom properties (`--emphasis`). */
export type Style = CSSProperties & Record<`--${string}`, number | string>

export interface Size {
  width: number
  height: number
}

const same = (a: ReadonlyMap<string, Size> | undefined, b: ReadonlyMap<string, Size>) =>
  a?.size === b.size && [...b].every(([id, size]) => a.get(id)?.width === size.width && a.get(id)?.height === size.height)

/** Each card's size as drawn, by row ID (`data-gha-node`), read again whenever a card resizes (fonts, content). */
export function useCardSizes(container: RefObject<HTMLElement | null>, key: unknown): Map<string, Size> | undefined {
  const [sizes, setSizes] = useState<Map<string, Size>>()
  useLayoutEffect(() => {
    const element = container.current
    if (!element) return undefined
    const read = () => {
      const next = new Map<string, Size>()
      for (const node of element.querySelectorAll<HTMLElement>('[data-gha-node]')) {
        const id = node.dataset.ghaNode
        if (id !== undefined) next.set(id, {width: Math.ceil(node.offsetWidth), height: Math.ceil(node.offsetHeight)})
      }
      setSizes(previous => (same(previous, next) ? previous : next))
    }
    read()
    const observer = new ResizeObserver(read)
    for (const node of element.querySelectorAll('[data-gha-node]')) observer.observe(node)
    return () => {
      observer.disconnect()
    }
  }, [container, key])
  return sizes
}

const stagePadding = 16

/** Space around the workflow, clear of what the host lays over the stage's top and bottom. */
export function useStagePadding(): {x: number; y: number; top: number} {
  const insetTop = useStageInsetTop()
  const insetBottom = useStageInsetBottom()
  // A host that says exactly what it overlays leaves both ends to the kit's `useCoveredPadding`.
  const covered = Boolean(useStageCover())
  const top = covered ? stagePadding : (insetTop ?? stagePadding)
  const y = covered ? stagePadding : Math.max(stagePadding, insetBottom ?? 0)
  return useMemo(() => ({x: stagePadding, y, top}), [y, top])
}
