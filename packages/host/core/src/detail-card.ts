import {useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject} from 'react'
import type {Row} from './model.js'
import type {ProjectionController} from './projection.js'
import {encodeTarget} from './targets/encoding.js'
import {useCardFocus} from './detail-card/focus.js'
import {coverSelector} from './stage/cover.js'
import {intersect, placeDetailCard, samePlacement, type DetailCardPlacement, type PlacementRect} from './detail-card/placement.js'

/** The options of `useDetailCard`: where the card is placed and when it opens. */
export interface DetailCardOptions {
  /**
   * The card's containing block: a positioned element around the stage (and the table and text views), whose visible
   * box the card stays within. Its layout never changes when the card opens.
   */
  container: RefObject<HTMLElement | null>
  /**
   * The whole view around the container. A press in it outside the container (its toolbar, notices and popovers)
   * keeps the card open: those controls act on what the card is about. Without it, any press outside the card closes it.
   */
  view?: RefObject<HTMLElement | null> | undefined
  /** Whether to show a card for the selection (default true). */
  enabled?: boolean
  /** Containers narrower than this show the card as a bottom sheet (default 640). */
  sheetBelow?: number
  /** PROTOTYPE: the popover's preferred width (default 320). */
  width?: number
  /**
   * PROTOTYPE: docks the card: a panel along the container's end edge (a bottom sheet on narrow containers) that
   * stays open, follows the selection and makes room for itself, rather than a popover a press outside dismisses.
   */
  pinned?: boolean
}

/** A detail card's state for a UI to draw: `useDetailCard`. */
export interface DetailCard {
  /** The row the card is about while it is open, else `null`. */
  row: Row | null
  /** PROTOTYPE: whether the card shows: open on a row, or pinned (with or without one). */
  active: boolean
  placement: DetailCardPlacement | null
  /** The card's position in its container (`position: absolute`), hidden until placed. */
  style: CSSProperties
  /** Attach to the card's element. */
  ref: (element: HTMLElement | null) => void
  /** Closes the card (the selection stays) and returns focus to where it came from: an element, or the renderer frame. */
  close: () => void
  /** Selects a row from inside the card (a connection), moving the card and keeping focus in it. */
  select: (rowId: string) => void
}

/**
 * The headless detail card for the selection: whether it is open, where it goes, and how it is dismissed. The card
 * overlays its container beside the selected item (`ProjectionController.anchorFor`, else the selected row's button
 * in a table or text view, `button[data-row-id]`), follows it as it moves, flips and shifts to stay in view, and on
 * containers narrower than `sheetBelow` is a bottom sheet. Opening never moves focus, except after a selection made
 * with the keyboard in the container (or from the card), when the card's title (`[data-detail-card-title]`) takes
 * it. Escape in the container, the close action or a pointer press outside the card (in the container, or outside
 * `view`) closes it; the selection stays, and any new selection opens it again. Closing returns focus to where it was before the card (or the renderer frame).
 */
export function useDetailCard(
  projection: ProjectionController,
  {container: containerRef, view, enabled = true, sheetBelow = 640, width, pinned = false}: DetailCardOptions,
): DetailCard {
  const selected = enabled ? (projection.selectedRow ?? null) : null
  const target = projection.selection?.target
  const key = selected ? `${selected.id}\u0000${target ? encodeTarget(target) : ''}` : null
  const [dismissed, setDismissed] = useState<string | null>(null)
  const [seen, setSeen] = useState(key)
  if (seen !== key) {
    setSeen(key)
    setDismissed(null)
  }
  const open = key !== null && key !== dismissed
  const row = pinned ? selected : open ? selected : null
  const active = enabled && (row !== null || pinned)
  const [card, setCard] = useState<HTMLElement | null>(null)
  const [placed, setPlaced] = useState<{placement: DetailCardPlacement; left: number; top: number; height: number} | null>(null)
  const placement = placed?.placement ?? null
  // The committed render's, for measuring; reading it there doesn't measure again when it changes.
  const anchorFor = useRef(projection.anchorFor)
  useLayoutEffect(() => {
    anchorFor.current = projection.anchorFor
  })

  const rowId = row?.id
  const measure = useCallback(() => {
    const box = containerRef.current
    if (!box || !card || (rowId === undefined && !pinned)) return
    const rect = box.getBoundingClientRect()
    const viewport = {x: 0, y: 0, width: document.documentElement.clientWidth || innerWidth, height: innerHeight}
    const bounds = intersect({x: rect.x, y: rect.y, width: rect.width, height: rect.height}, viewport) ?? {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: 0,
    }
    // The content's height in whole pixels (its text can make it fractional), so the card's edges land on whole pixels.
    const content = card.querySelector<HTMLElement>('[data-detail-card-content]')
    const frame = card.offsetHeight - card.clientHeight
    const natural = (content ? Math.ceil(content.getBoundingClientRect().height) : card.scrollHeight) + frame
    const commit = (next: DetailCardPlacement) => {
      // Whole pixels, in the container's padding box, so every gap the card leaves is a whole pixel too.
      const snapped = {
        ...next,
        x: Math.round(next.x),
        y: Math.round(next.y),
        width: Math.round(next.width),
        maxHeight: Math.floor(next.maxHeight),
      }
      const left = Math.round(snapped.x - rect.x - box.clientLeft)
      const top = Math.round(snapped.y - rect.y - box.clientTop)
      const height = pinned ? snapped.maxHeight : Math.min(natural, snapped.maxHeight)
      setPlaced(previous =>
        previous &&
        samePlacement(previous.placement, snapped) &&
        previous.left === left &&
        previous.top === top &&
        previous.height === height
          ? previous
          : {placement: snapped, left, top, height},
      )
    }
    if (pinned) {
      // Docked outside the stage: flush with the container's end (or, narrow, its foot), the stage reflowing beside it.
      const sheet = rect.width < sheetBelow
      const dock = sheet ? Math.round(Math.min(rect.height * 0.5, 480)) : 360
      commit(
        sheet
          ? {sheet, side: 'over', x: rect.x, y: rect.y + rect.height - dock, width: rect.width, maxHeight: dock}
          : {sheet, side: 'over', x: rect.x + rect.width - dock, y: rect.y, width: dock, maxHeight: rect.height},
      )
      return
    }
    // Over the stage: a popover keeps clear of what already covers the stage (the floating summary at its foot, a
    // pane's chips at its top), as a renderer does with the stage's covers; a bottom sheet lies over them.
    const middle = bounds.y + bounds.height / 2
    let top = bounds.y
    let bottom = bounds.y + bounds.height
    for (const cover of box.querySelectorAll<HTMLElement>(coverSelector)) {
      if (card.contains(cover)) continue
      const covered = cover.getBoundingClientRect()
      if (covered.width === 0 || covered.height === 0) continue
      if (covered.y + covered.height / 2 <= middle) top = Math.max(top, covered.bottom)
      else bottom = Math.min(bottom, covered.top)
    }
    const safe = {x: bounds.x, y: top, width: bounds.width, height: Math.max(0, bottom - top)}
    const sheet = bounds.width < sheetBelow
    let anchor: PlacementRect | null = rowId === undefined ? null : anchorFor.current(rowId)
    if (!anchor && rowId !== undefined) {
      const button = [...box.querySelectorAll<HTMLElement>(`button[data-row-id="${CSS.escape(rowId)}"]`)].find(
        element => !card.contains(element) && element.getClientRects().length > 0,
      )
      if (button) anchor = button.getBoundingClientRect()
    }
    anchor &&= intersect(anchor, safe)
    commit(
      placeDetailCard({
        anchor,
        height: natural,
        bounds: sheet ? bounds : safe,
        sheetBelow,
        ...(width === undefined ? {} : {width}),
      }),
    )
  }, [containerRef, card, rowId, sheetBelow, width, pinned])

  // The anchor moves when the renderer reports it, and the views' rows as they lay out (observed below).
  const anchors = projection.anchorFor
  if (!active && placed) setPlaced(null)
  useLayoutEffect(() => {
    if (active) measure()
  }, [active, row, measure, anchors])
  // A pinned card makes room for itself: the stage reflows beside (or above) it rather than under it.
  const docked = pinned && placed ? (placed.placement.sheet ? 'bottom' : 'end') : null
  const dockSize = placed ? (placed.placement.sheet ? placed.placement.maxHeight : placed.placement.width) : 0
  useLayoutEffect(() => {
    const box = containerRef.current
    if (!box || !docked) return undefined
    const property = docked === 'end' ? 'paddingRight' : 'paddingBottom'
    box.style[property] = `${dockSize}px`
    return () => {
      box.style[property] = ''
    }
  }, [containerRef, docked, dockSize])
  useEffect(() => {
    if (!active) return undefined
    let frame = 0
    const schedule = () => {
      if (!frame) {
        frame = requestAnimationFrame(() => {
          frame = 0
          measure()
        })
      }
    }
    addEventListener('scroll', schedule, {capture: true, passive: true})
    addEventListener('resize', schedule)
    const observer = new ResizeObserver(schedule)
    // A view switch, filter or playback step changes the rows a table or text view draws.
    const mutations = new MutationObserver(schedule)
    if (containerRef.current) {
      observer.observe(containerRef.current)
      mutations.observe(containerRef.current, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['hidden', 'class', 'style'],
      })
    }
    if (card) observer.observe(card)
    const content = card?.querySelector('[data-detail-card-content]')
    if (content) observer.observe(content)
    return () => {
      cancelAnimationFrame(frame)
      removeEventListener('scroll', schedule, {capture: true})
      removeEventListener('resize', schedule)
      observer.disconnect()
      mutations.disconnect()
    }
  }, [active, row, measure, containerRef, card])

  const {close, select} = useCardFocus({projection, container: containerRef, view, card, row, key, setDismissed, shown: placement !== null})

  const style: CSSProperties = placed
    ? {
        position: 'absolute',
        left: placed.left,
        top: placed.top,
        width: placed.placement.width,
        maxHeight: placed.placement.maxHeight,
        height: placed.height,
        zIndex: 20,
      }
    : {position: 'absolute', left: 0, top: 0, visibility: 'hidden', zIndex: 20}

  return {row, active, placement, style, ref: setCard, close, select}
}
