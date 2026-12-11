// Which folded modules the person opened (see `foldModules`), for the composition they are drawn in, and keeping the
// view on the module the person opened or folded again.
import {useCallback, useLayoutEffect, useRef, useState, type RefObject} from 'react'
import {diFoldPrefix, foldPlace} from './constants.js'
import {foldId} from './modules.js'

const none: ReadonlySet<string> = new Set()

/** Where the control the person activated was, in the scroller's view, and the scale it was drawn at. */
interface Activated {
  fold: string
  /** Whether it opened the module (from its fold card), or folded it again (from its frame's label). */
  opening: boolean
  x: number
  y: number
  scale: number
  /** How many times the view has been laid out since, waiting for the held scale. */
  waits: number
}

/** Opening and folding modules, and the view kept on the one activated last (`useOpenModules`). */
export interface OpenModules {
  /** The folded modules the person opened, by their cards' IDs. */
  open: ReadonlySet<string>
  /** Opens a fold's module, or folds it again when it is open but drawn folded (`keepOpened`). */
  openFold: (fold: string) => void
  /** Folds a module again, from its frame's label. */
  foldAgain: (fold: string) => void
  /** The drawn scale to keep while the composition is laid out again (the kit's `StageZoomOptions.hold`). */
  hold: {key: unknown; scale: number} | undefined
  /** Keeps the view on the module activated last, at the scale `scale` the stage draws now (see `useOpenModules`). */
  usePlace: (scale: number) => void
}

/** A module's frame (`data-module`) or fold card (`data-unit-id`) control in `root`. */
function controlOf(root: Element, fold: string, frame: boolean): Element | null {
  return frame
    ? root.querySelector(`[data-module="${CSS.escape(fold.slice(diFoldPrefix.length))}"] [role="button"]`)
    : root.querySelector(`[data-unit-id="${CSS.escape(fold)}"]`)
}

/** The middle of `element`, in `scroller`'s view. */
function placeOf(scroller: Element, element: Element): {x: number; y: number} {
  const view = scroller.getBoundingClientRect(),
    box = element.getBoundingClientRect()
  return {x: box.left + box.width / 2 - view.left, y: box.top + box.height / 2 - view.top}
}

/**
 * The folded modules the person opened, by their cards' IDs, and the actions that open one (its fold card, which
 * folds it again when it is open and drawn folded) or fold it again (its frame's label). A new `model` (another
 * document, or another scope) starts with every module folded again. Opening or folding one keeps the view on it: the
 * scale it was drawn at holds (`hold`), so its text never shrinks below where it was, and once laid out again the view
 * scrolls so the module's control (its frame's label once open, its card once folded) is where the one activated was,
 * as far as the scroll range allows, and in view; that control takes keyboard focus, so nobody loses their place
 * (`usePlace`, called after the stage's zoom).
 */
export function useOpenModules(model: unknown, scroller: RefObject<Element | null>): OpenModules {
  const [opened, setOpened] = useState<{model: unknown; folds: ReadonlySet<string>}>({model, folds: none})
  const open = opened.model === model ? opened.folds : none
  const [hold, setHold] = useState<{key: unknown; scale: number}>()
  const scale = useRef(0)
  const activated = useRef<Activated>(undefined)
  // Bumped to lay the view out again while it waits for the held scale, so it never waits on commits nothing else makes.
  const [, retry] = useState(0)
  const change = useCallback(
    (fold: string, keep: boolean, frame: boolean) => {
      const root = scroller.current
      const control = root && controlOf(root, fold, frame)
      if (root && control && scale.current > 0) {
        activated.current = {fold, opening: keep, ...placeOf(root, control), scale: scale.current, waits: 0}
        setHold({key: activated.current, scale: scale.current})
      }
      setOpened(previous => {
        const folds = new Set(previous.model === model ? previous.folds : none)
        if (keep) folds.add(fold)
        else folds.delete(fold)
        return {model, folds}
      })
    },
    [model, scroller],
  )
  const foldAgain = useCallback((fold: string) => change(fold, false, true), [change])
  // A fold card opens its module, or folds it again when it is open but the cap left all of it out (`keepOpened`).
  const openFold = useCallback((fold: string) => change(fold, !open.has(fold), false), [change, open])
  const usePlace = (drawn: number) => {
    useLayoutEffect(() => {
      scale.current = drawn
      const root = scroller.current
      const last = activated.current
      // Placed once the held scale is drawn (the render before it may still draw the old one), or after a few frames
      // when the zoom range keeps it from being drawn exactly: each frame waited for lays the view out again.
      if (!root || !last) return undefined
      last.waits++
      if (Math.abs(drawn - last.scale) > foldPlace.tolerance && last.waits < foldPlace.waits) {
        const frame = requestAnimationFrame(() => retry(count => count + 1))
        return () => cancelAnimationFrame(frame)
      }
      activated.current = undefined
      const control = (last.opening ? controlOf(root, last.fold, true) : null) ?? controlOf(root, last.fold, false)
      if (!control) return undefined
      const now = placeOf(root, control)
      root.scrollBy({left: now.x - last.x, top: now.y - last.y, behavior: 'instant'})
      // Where the scroll range can't keep it in place (a stage sized to its content scrolls with the host's page), the
      // nearest scroll that shows it.
      control.scrollIntoView({block: 'nearest', inline: 'nearest', behavior: 'instant'})
      if (control instanceof SVGElement || control instanceof HTMLElement) control.focus({preventScroll: true})
      return undefined
    })
  }
  return {open, openFold, foldAgain, hold, usePlace}
}

/** Each module drawn open that the person opened from its fold, with the fold's card ID, which folds it again. */
export function openedModules(groups: ReadonlyMap<string, unknown>, open: ReadonlySet<string>): Map<string, string> {
  return new Map([...groups.keys()].filter(module => open.has(foldId(module))).map(module => [module, foldId(module)]))
}
