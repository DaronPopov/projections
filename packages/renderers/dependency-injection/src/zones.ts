// A unit card's zones (its registration, contract and implementation, or the whole card for a type registered as
// itself): the paths that partition it, and which one the selection is in.
import {diMetrics, halfWidth, headerHeight} from './geometry.js'
import type {DiUnit} from './model.js'

/** A zone of a unit card. */
export type ZoneName = 'registration' | 'contract' | 'implementation' | 'whole'

/**
 * The card's parts, which partition it: the kind line's row is the contract's, but for the lifetime at its right,
 * which is the registration's; the rest is the implementation's (all of it but the lifetime when the implementation
 * is registered as its own type). Each is a path, for its hit area and its tint, drawn under the text and clipped to
 * the card's rounded shape, so it never outlines or overflows the card. A tint is kept `inset` inside the card's
 * sides, within its edge, so the edge stays the card's largest shape and its ring is never covered.
 */
export function zonePaths(registration: number | undefined, cardHeight: number, inset = 0): Record<ZoneName, string> {
  const top = -cardHeight / 2
  const [left, right, bottom] = [-halfWidth + inset, halfWidth - inset, top + cardHeight - inset]
  const rect = (x: number, y: number, width: number, height: number) => {
    const [x0, y0] = [Math.max(x, left), Math.max(y, top + inset)]
    const [x1, y1] = [Math.min(x + width, right), Math.min(y + height, bottom)]
    return x1 > x0 && y1 > y0 ? `M${x0} ${y0}H${x1}V${y1}H${x0}Z` : ''
  }
  const lifetime = registration ?? 0
  return {
    registration: rect(halfWidth - lifetime, top, lifetime, headerHeight),
    contract: rect(-halfWidth, top, diMetrics.width - lifetime, headerHeight),
    implementation: rect(-halfWidth, top + headerHeight, diMetrics.width, cardHeight - headerHeight),
    whole:
      rect(-halfWidth, top, diMetrics.width - lifetime, headerHeight) +
      rect(-halfWidth, top + headerHeight, diMetrics.width, cardHeight - headerHeight),
  }
}

/**
 * The zone of a unit's card the selection is in: its registration, its contract (when it has one apart from its
 * implementation) or its implementation (the whole card for a type registered as itself); none when nothing of it is.
 */
export function selectedZoneOf(
  unit: Pick<DiUnit, 'registrationId' | 'serviceId' | 'implementationId' | 'contract'>,
  selected: (id?: string) => boolean,
  implementationZone: ZoneName,
): ZoneName | undefined {
  if (selected(unit.registrationId)) return 'registration'
  if (selected(unit.serviceId) && unit.contract) return 'contract'
  if (selected(unit.implementationId) || selected(unit.serviceId)) return implementationZone
  return undefined
}
