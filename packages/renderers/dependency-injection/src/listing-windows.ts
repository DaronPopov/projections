// Where a transition card's places change (see `listing-transition.ts`): when each one's room opens or closes and its
// row fades, in the kit's step windows; when the resolved note moves; and how visible a row is at a moment.
import {smoothstep, stepProgress, type StepWindows} from '@githubnext/projections-renderer-kit'
import {reorderShares} from './constants.js'
import type {RegistrationSlot} from './registrations.js'
import type {Window} from './union.js'

/** A place with its windows: where its room changes (`size`) and where its row fades (`fade`). */
export interface WindowedSlot extends RegistrationSlot {
  size?: Window | undefined
  fade?: Window | undefined
}

/** A step's windows, by the row IDs it changes (see the kit's `stepWindows`). */
export type WindowsOf = (id: string | undefined) => StepWindows | undefined

/** The earliest, or latest, of some windows by their centre. */
const earliest = (windows: readonly (Window | undefined)[]) =>
  windows.filter(window => window !== undefined).toSorted((a, b) => a.time - b.time)[0]
const latest = (windows: readonly (Window | undefined)[]) =>
  windows.filter(window => window !== undefined).toSorted((a, b) => b.time - a.time)[0]

/**
 * Where a place's room changes and where its row fades (see `listing-transition.ts`): an arriving row's room opens in the
 * move window of the earliest of its own step and the steps that shift a row after it down (`down`), and it fades in
 * its own step's fade-in; a departing row fades out in its own step and its room closes in the latest such move
 * window (`up`); a moving row's places change over its link's step (`reorderWindows`), or, when no step changes its
 * link (a row the reorder moved around, at the same place in both), the earliest step that changes a link of the card
 * (`links`). A row no step changes uses `fallback` for both.
 */
export function slotWindows(
  slot: RegistrationSlot,
  windowsOf: WindowsOf,
  shifts: {down: readonly StepWindows[]; up: readonly StepWindows[]; links: readonly StepWindows[]},
  fallback: Window,
): {size?: Window; fade?: Window} {
  const own = windowsOf(slot.row.entry.id)
  const link = windowsOf(slot.row.after?.link ?? slot.row.before?.link)
  if (slot.kind === 'arrives') {
    return {size: earliest([own?.move, ...shifts.down.map(item => item.move)]) ?? fallback, fade: own?.fadeIn ?? fallback}
  }
  if (slot.kind === 'departs') {
    return {size: latest([own?.move, ...shifts.up.map(item => item.move)]) ?? fallback, fade: own?.fadeOut ?? fallback}
  }
  if (slot.kind === 'stays') return {}
  return reorderWindows(link?.move ?? earliest(shifts.links.map(item => item.move)) ?? fallback, slot.kind)
}

/**
 * A moving row's windows in its link's move window (see `reorderShares`): it fades out at its old place over the first
 * share, its two places' rooms swap over the middle, and it fades in at its new place over the last share. So it is
 * hidden while it passes the rows between.
 */
function reorderWindows(window: Window, kind: 'moves-from' | 'moves-to'): {size: Window; fade: Window} {
  const fade = window.radius * reorderShares.fade
  const edge = window.radius - fade
  return {
    size: {time: window.time, radius: window.radius - 2 * fade},
    fade: {time: kind === 'moves-from' ? window.time - edge : window.time + edge, radius: fade},
  }
}

/**
 * Where the resolved note moves (a single injection resolves the last registration): as the row it moves to arrives
 * (its fade-in) or shifts into the last place (its link's move), else as the row it leaves departs or shifts, else over
 * the unit's step (`fallback`). So a reorder or an insertion moves the note with the rows it is about.
 */
export function resolvedWindow(slots: readonly WindowedSlot[], windowsOf: WindowsOf, fallback: Window): Window {
  const becomes = (slot: WindowedSlot) => (slot.row.after?.resolved === true ? 0 : 1)
  const candidates = slots
    .filter(slot => slot.kind !== 'moves-from' && (slot.row.before?.resolved === true) !== (slot.row.after?.resolved === true))
    .toSorted((x, y) => becomes(x) - becomes(y))
  for (const slot of candidates) {
    const window = slot.fade ?? windowsOf(slot.row.after?.link ?? slot.row.before?.link)?.move
    if (window) return window
  }
  return fallback
}

/**
 * How visible a place's row is: an arriving or departing row fades; a moving row (drawn at its new place, `from` its
 * old one) fades out of its old place and into its new one (`reorderWindows`).
 */
export function slotOpacity(slot: WindowedSlot, progress: number, from: WindowedSlot | undefined): number {
  const faded = (window: Window | undefined) => (window ? smoothstep(stepProgress(window, progress)) : 0)
  if (slot.kind === 'moves-to') return 1 - faded(from?.fade) + faded(slot.fade)
  if (!slot.fade) return 1
  return slot.kind === 'arrives' ? faded(slot.fade) : 1 - faded(slot.fade)
}
