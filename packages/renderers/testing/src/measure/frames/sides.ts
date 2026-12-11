// A frame's sides: rows that leave a gap in the edge their neighbours draw.
import type {CoveredFrame} from '../../types.js'
import {colorAlpha, describe, px, visible} from '../paint.js'

export type Side = 'top' | 'right' | 'bottom' | 'left'

const transparent = (color: string) => colorAlpha(color) <= 0.01

/**
 * The sides a box's inset shadows draw a sharp, visible edge along: offset toward a side, or spread all round (as a data
 * table's first cell draws the table's left edge).
 */
export function shadowSides(style: CSSStyleDeclaration): Set<Side> {
  const sides = new Set<Side>()
  for (const shadow of style.boxShadow === 'none' ? [] : style.boxShadow.split(/,(?![^(]*\))/u)) {
    if (!/\binset\b/u.test(shadow)) continue
    const color = /(?:rgba?|color|hsla?|oklch|oklab|lab|lch)\([^)]*\)|transparent/u.exec(shadow)?.[0] ?? 'currentColor'
    if (color !== 'currentColor' && transparent(color)) continue
    const [x = 0, y = 0, blur = 0, spread = 0] = shadow
      .replace(color, '')
      .split(/\s+/u)
      .filter(part => /^-?[\d.]+px$/u.test(part))
      .map(px)
    if (blur > 0.01) continue
    if (x > 0.01 || spread > 0.01) sides.add('left')
    if (x < -0.01 || spread > 0.01) sides.add('right')
    if (y > 0.01 || spread > 0.01) sides.add('top')
    if (y < -0.01 || spread > 0.01) sides.add('bottom')
  }
  return sides
}

/** Whether a box draws a visible border along a side. */
export const bordered = (style: CSSStyleDeclaration, side: Side) =>
  style.getPropertyValue(`border-${side}-style`) !== 'none' &&
  px(style.getPropertyValue(`border-${side}-width`)) > 0 &&
  !transparent(style.getPropertyValue(`border-${side}-color`))

/** Whether a box draws an edge along a side: a visible border, or a sharp, visible inset shadow. */
export const drawsSide = (style: CSSStyleDeclaration, side: Side) => bordered(style, side) || shadowSides(style).has(side)

export const sides = ['left', 'right'] as const

/** How far a box's side is from its container's, inward. */
export function inward(box: DOMRect, outer: DOMRect, side: Side): number {
  if (side === 'left') return box.left - outer.left
  if (side === 'right') return outer.right - box.right
  if (side === 'top') return box.top - outer.top
  return outer.bottom - box.bottom
}

/**
 * Whether a row draws its container's edge along a side: itself, or a shown cell at that side its full height (less
 * the row's top and bottom lines, and a rounding's fraction).
 */
function rowDraws(row: Element, side: Side): boolean {
  if (drawsSide(getComputedStyle(row), side)) return true
  const box = row.getBoundingClientRect()
  return [...row.children].some(cell => {
    const at = cell.getBoundingClientRect()
    return Math.abs(inward(at, box, side)) <= 1 && at.height >= box.height - 2.5 && visible(cell) && drawsSide(getComputedStyle(cell), side)
  })
}

/** Whether a box, or an ancestor with the same side, rounds its corners on that side: the rows form a frame. */
function rounded(element: Element, side: Side): boolean {
  const box = element.getBoundingClientRect()
  for (let frame: Element | null = element; frame; frame = frame.parentElement) {
    if (Math.abs(inward(box, frame.getBoundingClientRect(), side)) > 1) return false
    const style = getComputedStyle(frame)
    const corners = side === 'left' ? ['top-left', 'bottom-left'] : ['top-right', 'bottom-right']
    if (corners.some(corner => px(style.getPropertyValue(`border-${corner}-radius`)) > 1)) return true
  }
  return false
}

/** Whether a box, or an ancestor whose side is the same, draws that side itself: its rows needn't. */
function drawnAround(element: Element, side: Side): boolean {
  const box = element.getBoundingClientRect()
  for (let frame: Element | null = element; frame; frame = frame.parentElement) {
    if (Math.abs(inward(box, frame.getBoundingClientRect(), side)) > 1) return false
    if (drawsSide(getComputedStyle(frame), side)) return true
  }
  return false
}

/**
 * Rows that leave a gap in a frame's side: in a rounded box drawn by its rows (a data table's frame, each row its
 * stretch of the edge), a row across the box's width that draws no edge where at least two others do, so the edge
 * breaks off beside it (a fold's band, a row of another kind). A box that draws the side itself, or sits flush in one
 * that does, has its edge whole whatever its rows draw.
 */
export function undrawnSides(root: Element = document.body): CoveredFrame[] {
  const found: CoveredFrame[] = []
  for (const parent of root.querySelectorAll('*')) {
    if (parent instanceof SVGElement || parent.childElementCount < 3 || !visible(parent)) continue
    const box = parent.getBoundingClientRect()
    const rows = [...parent.children].filter(row => {
      if (row instanceof SVGElement || !visible(row)) return false
      const at = row.getBoundingClientRect()
      return at.height > 0 && sides.every(side => Math.abs(inward(at, box, side)) <= 1)
    })
    if (rows.length < 3) continue
    for (const side of sides) {
      const drawing = rows.filter(row => rowDraws(row, side))
      if (drawing.length < 2 || drawing.length === rows.length || !rounded(parent, side) || drawnAround(parent, side)) continue
      for (const row of rows) {
        if (!drawing.includes(row)) found.push({element: describe(parent), fill: describe(row), side, gap: true})
      }
    }
  }
  return found
}
