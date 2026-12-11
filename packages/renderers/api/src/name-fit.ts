// How a compact row draws its name: wrapped when the row has room for it, or cut to one line where wrapping would
// make a one-line row taller. A compact list names each declaration by its qualified name, and in a list of overloads
// the part that tells them apart is at its end (`WithHostPort(IResourceBuilder<RedisCommanderResource>, Int32?)`), so
// a cut name hides it. A row already taller than a line (its signature wraps, or its signature is stacked under its
// name in a narrow frame) has the room, and its name wraps where the kit's `BreakableText` breaks data text.
import {useLayoutEffect, type RefObject} from 'react'
import {oneLineFactor} from './constants.js'

/** A compact row's name wrapped onto as many lines as it needs, or cut to one. */
export type NameFit = 'wrap' | 'cut'

/** Where a row's name and signature cells are, and the height of one line of each, in CSS pixels. */
export interface RowLayout {
  name: {top: number; line: number}
  signature: {top: number; height: number; line: number}
}

/**
 * How a compact row draws its name: cut only when the row is otherwise one line, its signature beside its name (it
 * starts on the name's first line) and no taller than a line; else wrapped. Which it is never depends on the name's
 * own height, so drawing it one way or the other can't change it.
 */
export function nameFit({name, signature}: RowLayout): NameFit {
  const beside = signature.top < name.top + name.line
  const oneLine = signature.height <= Math.max(signature.line, name.line) * oneLineFactor
  return beside && oneLine ? 'cut' : 'wrap'
}

/** An element's line height in pixels: its `line-height`, or its font size where that is `normal`. */
function lineHeight(element: Element): number {
  const style = getComputedStyle(element)
  const height = Number.parseFloat(style.lineHeight)
  return Number.isFinite(height) ? height : Number.parseFloat(style.fontSize)
}

/**
 * The row's layout, from its name cell and signature cell, in the CSS pixels of its own layout: `offsetTop` and
 * `offsetHeight`, which a host's scale (a stage zoomed to fit its frame) leaves alone, as it does line heights. The
 * cells share the row as their offset parent.
 */
function layoutOf(name: HTMLElement, signature: HTMLElement): RowLayout {
  return {
    name: {top: name.offsetTop, line: lineHeight(name)},
    signature: {top: signature.offsetTop, height: signature.offsetHeight, line: lineHeight(signature.firstElementChild ?? signature)},
  }
}

/** Where a compact name cut on purpose is marked so (the renderer checks' `wrap-before-cut` takes it as a density cut). */
const cutAttribute = 'data-projections-cut'

/**
 * Marks each compact name under `root` that `nameFit` cuts (`data-projections-cut="density"`, which the stylesheet
 * draws on one line, cut with an ellipsis) and unmarks the rest. Every row is read before any is marked, so the list
 * lays out once, and marking redraws no row: the name's markup is the same either way.
 */
function markCuts(root: HTMLElement): void {
  const fits = [...root.querySelectorAll<HTMLElement>('.api-declaration')].flatMap(row => {
    const name = row.querySelector<HTMLElement>(':scope > .api-declaration-name')
    const signature = row.querySelector<HTMLElement>(':scope > .api-declaration-signature')
    const button = name?.querySelector<HTMLElement>('.api-compact-name')
    return name && signature && button ? [{button, fit: nameFit(layoutOf(name, signature))}] : []
  })
  for (const {button, fit} of fits) {
    if (fit === 'cut') button.setAttribute(cutAttribute, 'density')
    else button.removeAttribute(cutAttribute)
  }
}

/**
 * Cuts the compact names under `root` that `nameFit` cuts, when the list is compact (`active`): before paint whenever
 * what it draws changes (`drawn`, the caller's memoized rows), and again when its width changes or its fonts arrive.
 * The whole list is measured at once and marked in place (`markCuts`), not held as state: a row measuring itself, or
 * a list whose state the cuts were, redrew a long list's rows on every drawing, which made its renderer checks run
 * long. Until measured (a page drawn without layout) every name wraps, so what tells it apart is never hidden.
 */
export function useNameCuts(root: RefObject<HTMLElement | null>, active: boolean, drawn: unknown): void {
  useLayoutEffect(() => {
    const element = root.current
    if (!active || !element) return undefined
    markCuts(element)
    let width = element.offsetWidth
    const observer = new ResizeObserver(() => {
      if (element.offsetWidth === width) return
      width = element.offsetWidth
      markCuts(element)
    })
    observer.observe(element)
    // A web font that arrives later draws signatures at another width, which may wrap them.
    let current = true
    void element.ownerDocument.fonts.ready.then(() => {
      if (current) markCuts(element)
    })
    return () => {
      current = false
      observer.disconnect()
      for (const button of element.querySelectorAll(`.api-compact-name[${cutAttribute}]`)) button.removeAttribute(cutAttribute)
    }
  }, [root, active, drawn])
}
