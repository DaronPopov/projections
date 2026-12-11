// Scroll containers: naming them for mirroring between panes, finding them again, and revealing an item in them.
import type {ScrollPosition} from '../protocol.js'
import {scrollAttribute} from './attributes.js'

/** Positions the controller set itself, by scroll key (`''` for the document), so it doesn't report them back. */
export type AppliedScrolls = Map<string, {x: number; y: number}>

/** The key that names a scroll container in both panes: its `data-projections-scroll`, or its structural path. */
export function scrollKey(target: Element): string | undefined {
  const document = target.ownerDocument
  if (target === document.scrollingElement || target === document.documentElement || target === document.body) return undefined
  const named = target.closest(`[${scrollAttribute}]`)
  if (named === target) return named.getAttribute(scrollAttribute) ?? undefined
  const path: string[] = []
  for (let element: Element | null = target; element && element !== document.body; element = element.parentElement) {
    const parent: Element | null = element.parentElement
    path.unshift(`${element.tagName.toLowerCase()}:${parent ? [...parent.children].indexOf(element) : 0}`)
  }
  return path.join('>').slice(0, 256)
}

/** The scroll container a key names, or `null` when this document has none. */
export function scrollTarget(document: Document, key: string | undefined): Element | null {
  if (key === undefined) return document.scrollingElement
  const named = document.querySelector(`[${scrollAttribute}="${CSS.escape(key)}"]`)
  if (named) return named
  let element: Element | null = bodyOf(document)
  for (const step of key.split('>')) {
    const [tag, index] = step.split(':')
    const child: Element | undefined = element?.children[Number(index)]
    if (!child || child.tagName.toLowerCase() !== tag) return null
    element = child
  }
  return element
}

/** Scrolls `target` to `position`, recorded as applied, unless it is already there. */
export function applyScroll(target: Element, key: string | undefined, position: ScrollPosition, applied: AppliedScrolls) {
  if (Math.abs(target.scrollLeft - position.x) < 1 && Math.abs(target.scrollTop - position.y) < 1) return
  applied.set(key ?? '', position)
  target.scrollLeft = position.x
  target.scrollTop = position.y
}

/** The nearest ancestor that scrolls (has overflow to scroll), up to the document. */
function scrollerOf(view: Window, element: Element): Element | null {
  const document = element.ownerDocument
  for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    const style = view.getComputedStyle(parent)
    const scrolls = (value: string) => value === 'auto' || value === 'scroll'
    if (
      (scrolls(style.overflowY) && parent.scrollHeight > parent.clientHeight + 1) ||
      (scrolls(style.overflowX) && parent.scrollWidth > parent.clientWidth + 1)
    ) {
      return parent
    }
  }
  return element === document.scrollingElement ? null : document.scrollingElement
}

/** One axis of a scroller: where its scrollport starts and how long it is, in the viewport, and its scroll range. */
export interface RevealAxis {
  /** The current scroll position. */
  scroll: number
  /** The scroll length: the content's, which the position stays within. */
  scrollSize: number
  /** Where the scrollport starts, in the viewport. */
  start: number
  /** The scrollport's length. */
  size: number
  /** The scroller's scroll padding at either end (CSS `scroll-padding`), where revealed content shouldn't sit. */
  paddingStart: number
  paddingEnd: number
}

/**
 * Along one axis, whether the span `from`–`to` is outside the scrollport less its scroll padding, and the scroll position that reveals it,
 * within the scroll range, if it is (else the current position). The revealing rule:
 * - A span that fits in the scrollport (less its scroll padding) is centred, so an item's counterpart in the other pane
 *   lines up with it.
 * - A span longer than that is shown from its start (a group's header, a card's title), at the scrollport's start past
 *   its padding. Centring it would hide both its ends and leave only its sides in view: a box with no top or bottom,
 *   which reads as a frame scrolling inside the stage.
 */
export function revealAlong(axis: RevealAxis, from: number, to: number): {hidden: boolean; value: number} {
  const {scroll, scrollSize, start, size, paddingStart, paddingEnd} = axis
  // What the scroll padding covers (a pane's label, a floating summary) doesn't show the item either.
  const hidden = from < start + paddingStart || to > start + size - paddingEnd
  if (!hidden) return {hidden, value: scroll}
  const room = size - paddingStart - paddingEnd
  const length = to - from
  const value = length > room ? scroll + from - (start + paddingStart) : scroll + from + length / 2 - (start + paddingStart + room / 2)
  return {hidden, value: Math.max(0, Math.min(scrollSize - size, value))}
}

/** A scroll padding in CSS px (`auto` is none). */
function paddingOf(value: string): number {
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) ? parsed : 0
}

/** The box a scroller shows its content in, in the viewport, and its scroll padding. */
function scrollport(view: Window, scroller: Element, isDocument: boolean) {
  const style = view.getComputedStyle(scroller)
  const padding = {
    top: paddingOf(style.scrollPaddingTop),
    right: paddingOf(style.scrollPaddingRight),
    bottom: paddingOf(style.scrollPaddingBottom),
    left: paddingOf(style.scrollPaddingLeft),
  }
  if (isDocument) return {left: 0, top: 0, width: view.innerWidth, height: view.innerHeight, padding}
  const box = scroller.getBoundingClientRect()
  const {clientLeft, clientTop, clientWidth: width, clientHeight: height} = scroller
  return {left: box.left + clientLeft, top: box.top + clientTop, width, height, padding}
}

/**
 * Scrolls an item selected elsewhere into view in each scrolling container that hides it (`revealAlong`: centred when
 * it fits, from its start when it doesn't), so the counterpart of an item selected in the other pane is in view (and
 * side by side's connector can join them). The scroll is recorded as applied, so scroll sync doesn't mirror it back to
 * the pane the person selected in.
 */
export function reveal(view: Window, element: Element, applied: AppliedScrolls) {
  let rect = element.getBoundingClientRect()
  if (!rect.width && !rect.height) return
  for (let scroller = scrollerOf(view, element); scroller; scroller = scrollerOf(view, scroller)) {
    const isDocument = scroller === element.ownerDocument.scrollingElement
    const {left, top, width, height, padding} = scrollport(view, scroller, isDocument)
    const x = revealAlong(
      {
        scroll: scroller.scrollLeft,
        scrollSize: scroller.scrollWidth,
        start: left,
        size: width,
        paddingStart: padding.left,
        paddingEnd: padding.right,
      },
      rect.left,
      rect.right,
    )
    const y = revealAlong(
      {
        scroll: scroller.scrollTop,
        scrollSize: scroller.scrollHeight,
        start: top,
        size: height,
        paddingStart: padding.top,
        paddingEnd: padding.bottom,
      },
      rect.top,
      rect.bottom,
    )
    if (x.hidden || y.hidden) {
      const position = {x: x.value, y: y.value}
      if (Math.abs(position.x - scroller.scrollLeft) >= 1 || Math.abs(position.y - scroller.scrollTop) >= 1) {
        applied.set(scrollKey(scroller) ?? '', position)
        scroller.scrollLeft = position.x
        scroller.scrollTop = position.y
        rect = element.getBoundingClientRect()
      }
    }
    if (isDocument) break
  }
}

/** A document's body, which a document still loading hasn't got, whatever its type says. */
function bodyOf(document: Document): HTMLElement | null {
  return document.body
}
