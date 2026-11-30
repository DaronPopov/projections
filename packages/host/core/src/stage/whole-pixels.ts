import {useLayoutEffect, type RefObject} from 'react'

/**
 * How much the transforms around `element` scale it as drawn: 1 unless a page scales the stage (a picture of it, or a
 * stage drawn larger than its room and shown smaller). The product of each ancestor's `transform` and `scale`.
 */
function drawnScale(element: HTMLElement): number {
  let scale = 1
  for (let above = element.parentElement; above; above = above.parentElement) {
    const style = getComputedStyle(above)
    if (style.transform && style.transform !== 'none') {
      const matrix = new DOMMatrixReadOnly(style.transform)
      scale *= Math.hypot(matrix.a, matrix.b)
    }
    if (style.scale && style.scale !== 'none') scale *= Number.parseFloat(style.scale) || 1
  }
  return scale
}

/**
 * Keeps an element the stage floats over its frames (the utility bar, a pane chip) on whole pixels: a stage that rests
 * at a fractional offset in its page (under a host's header), a centred bar, or a sticky one the page scrolls under,
 * would otherwise draw its edges between pixels. It nudges the element by the fraction (`translate`), measured again as
 * it, its parent or the page resizes, and as the page scrolls. Under a page's transform that scales the stage, a CSS
 * pixel isn't a screen pixel and the element's box as drawn isn't its box as laid out, so there are no whole pixels to
 * keep it on: it is left as laid out.
 */
export function useWholePixels(ref: RefObject<HTMLElement | null>, {width: round = false}: {width?: boolean} = {}): void {
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return undefined
    const align = () => {
      element.style.translate = ''
      if (Math.abs(drawnScale(element) - 1) > 1e-6) {
        if (round) element.style.width = ''
        return
      }
      // A width its text decides can be fractional, which leaves one edge between pixels however it's nudged: `width`
      // takes the next whole pixel, for an element whose size only its text changes (a chip), measured again when it does.
      if (round) {
        element.style.width = ''
        const width = element.getBoundingClientRect().width
        if (Math.abs(Math.ceil(width) - width) > 0.01) element.style.width = `${Math.ceil(width)}px`
      }
      const {left, top} = element.getBoundingClientRect()
      const x = Math.round(left) - left,
        y = Math.round(top) - top
      if (Math.abs(x) > 0.01 || Math.abs(y) > 0.01) element.style.translate = `${x}px ${y}px`
    }
    align()
    // Observers report after layout and before paint, and the page's scroll once a frame, so aligning straight away
    // lands in the same frame; the nudge changes no size, so it doesn't report again.
    const observer = new ResizeObserver(align)
    observer.observe(element)
    if (element.parentElement) observer.observe(element.parentElement)
    observer.observe(element.ownerDocument.documentElement)
    const text = new MutationObserver(align)
    if (round) text.observe(element, {subtree: true, childList: true, characterData: true})
    const view = element.ownerDocument.defaultView
    view?.addEventListener('scroll', align, {capture: true, passive: true})
    return () => {
      observer.disconnect()
      text.disconnect()
      view?.removeEventListener('scroll', align, {capture: true})
    }
  }, [ref, round])
}
