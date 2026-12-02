// Change-run edges for Playwright specs: `changeEdges` runs inside the renderer document (pass it to
// `locator('.pk').evaluate`), so it must stay self-contained: no imports or closures.

/**
 * Issues with how changed rows meet each other and their container, from painted styles and geometry:
 *
 * - **Doubled edges.** Two changed rows that meet, one above the other, paint both pixel rows of the line between them
 *   (each its own border, or a kit run's edge drawn outside onto its neighbour), so the boundary reads as two lines. A run of changed rows has
 *   one edge between neighbours: mark them with the kit's `regionRuns`.
 * - **Tints that stop short.** A tinted changed row that spans most of its frame (a kit `Group` or `pk-frame`, 80% of
 *   its inner width or more) stops more than a pixel short of the frame's inner sides, so its tint and edge float
 *   inside the card instead of reaching its edges. Rows side by side (a split diff's cells) are narrower and exempt,
 *   as is a kit region that isn't a run (`pk-region` alone: a box with its own edge, such as a chip).
 *
 * Only painted changes count: an item at emphasis 0 (highlighting off, or an endpoint) has no edge or tint.
 */
export function changeEdges(root: Element): string[] {
  const issues: string[] = []
  const alpha = (color: string) => {
    if (!color || color === 'transparent' || color === 'none') return 0
    const match = /rgba?\(([^)]+)\)/u.exec(color) ?? /color\(srgb ([^)]+)\)/u.exec(color)
    const parts = (match?.[1] ?? '').split(/[\s,/]+/u).filter(Boolean)
    const opacity = parts[3]
    return opacity === undefined ? 1 : Number.parseFloat(opacity)
  }
  const name = (element: Element) =>
    element.getAttribute('data-entity-id') ?? `${element.localName}.${[...element.classList].slice(0, 2).join('.')}`
  const shadowPaints = (shadow: string) => shadow !== 'none' && alpha(shadow) > 0.01
  /** Whether a side's own border is painted (inside the element). */
  const border = (element: Element, side: 'top' | 'bottom') => {
    const style = getComputedStyle(element)
    const width = Number.parseFloat(side === 'top' ? style.borderTopWidth : style.borderBottomWidth)
    const lineStyle = side === 'top' ? style.borderTopStyle : style.borderBottomStyle
    const color = side === 'top' ? style.borderTopColor : style.borderBottomColor
    if (width > 0 && lineStyle !== 'none' && alpha(color) > 0.01) return true
    // A kit region that isn't a run edges all four sides with an inset shadow.
    return element.matches('.pk-region:not(.pk-region-run)') && shadowPaints(style.boxShadow)
  }
  /** Whether a kit run paints its edge one stroke outside this side, over its neighbour's line. */
  const outside = (element: Element, side: 'top' | 'bottom') => {
    if (!element.classList.contains('pk-region-run')) return false
    const out =
      Number.parseFloat(getComputedStyle(element).getPropertyValue(side === 'top' ? '--pk-run-out-top' : '--pk-run-out-bottom')) || 0
    return out > 0 && shadowPaints(getComputedStyle(element, '::before').boxShadow)
  }
  const tinted = (element: Element) => alpha(getComputedStyle(element).backgroundColor) > 0.01

  const changed = [...root.querySelectorAll('[data-change]')].filter(
    element => !element.matches('.pk-group, .pk-frame') && element.getClientRects().length > 0,
  )
  const set = new Set(changed)
  for (const upper of changed) {
    const lower = upper.nextElementSibling
    if (!lower || !set.has(lower)) continue
    const a = upper.getBoundingClientRect(),
      b = lower.getBoundingClientRect()
    // Rows that overlap share their border's pixels (collapsed borders); only rows that meet exactly have two lines
    // to draw: the upper row's last pixel row and the lower row's first. Each takes a border inside its row, or a
    // run's edge drawn outside the row on the other side. Both painted is a doubled edge.
    const meeting = Math.abs(a.bottom - b.top) <= 0.5 && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1
    const upperLine = border(upper, 'bottom') || outside(lower, 'top')
    const lowerLine = border(lower, 'top') || outside(upper, 'bottom')
    if (meeting && upperLine && lowerLine) {
      issues.push(`doubled change edge between ${name(upper)} and ${name(lower)}: mark neighbouring changed rows as one run`)
    }
  }
  for (const row of changed) {
    // A kit region that isn't a run is a box with its own edge (a chip, a cell), inset on purpose.
    if (!tinted(row) || row.matches('.pk-region:not(.pk-region-run)')) continue
    const frame = row.parentElement?.closest('.pk-group, .pk-frame')
    if (!frame) continue
    const box = frame.getBoundingClientRect(),
      style = getComputedStyle(frame)
    const left = box.left + Number.parseFloat(style.borderLeftWidth),
      right = box.right - Number.parseFloat(style.borderRightWidth)
    const rect = row.getBoundingClientRect()
    if (rect.width < 0.8 * (right - left)) continue
    const short = Math.max(rect.left - left, right - rect.right)
    if (short > 1) issues.push(`${name(row)}'s change tint stops ${short.toFixed(1)}px short of its frame's side`)
  }
  return issues
}
