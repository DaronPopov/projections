// Trunks moved off neighbouring runs: every route leaving a port the same way turns at one place, clear of others.
import {trackSpacing} from '../../routes/tracks.js'
import {straightRuns} from '../geometry.js'
import type {RoutingContext, Segment} from './context.js'
import {fitsBands, moveRun, runAt, type Run} from './runs.js'
import {trunkMoveStep} from '../../constants.js'

/** Each segment's port, while its start stays the same point. */
const ports = new WeakMap<Segment, {start: Segment['start']; port: string}>()

/** A run another trunk's runs keep a track away from. */
interface Neighbour {
  /** The port its route leaves (`portOf`): a trunk's own runs are no neighbours of it. */
  port: string
  /** How its route is drawn (`Segment.bundle`): a run on one drawn differently hides one line under the other. */
  bundle: string
  along: number
  low: number
  high: number
}

/**
 * A direct run never lies beside a run of a route around cards (ELK's course) or another trunk's: each trunk moves
 * off along its band, as one; when it can't, the gap must grow by a track (`crowding`).
 */
export function moveTrunksOff(ctx: RoutingContext, all: readonly Segment[], runs: ReadonlyMap<Segment, Run>): void {
  const {along, across} = ctx
  // A run that couldn't turn on the track it was given (`separateBundles`) lost its S for a corridor or ELK's course:
  // it is no trunk to move any more, but a fixed neighbour like any other route without a band.
  const banded = [...runs.keys()].filter(segment => segment.band)
  const fixed: Neighbour[] = all
    .filter(segment => !segment.band && !!segment.route)
    .flatMap(segment =>
      straightRuns(segment.route!)
        .filter(run => Math.abs(along(run.to) - along(run.from)) < 0.01)
        .map(run => ({
          port: portOf(segment),
          bundle: segment.bundle ?? '',
          along: along(run.from),
          low: Math.min(across(run.from), across(run.to)),
          high: Math.max(across(run.from), across(run.to)),
        })),
    )
  // A trunk moves as one: every route leaving its port the same way turns at the same place.
  const middleOf = (segment: Segment) => runAt(ctx, segment)
  const trunkOf = (segment: Segment) =>
    `${segment.start.x.toFixed(1)},${segment.start.y.toFixed(1)},${runs.get(segment)!.sign},${middleOf(segment).toFixed(0)}`
  const groups = new Map<string, Segment[]>()
  for (const segment of banded) groups.set(trunkOf(segment), [...(groups.get(trunkOf(segment)) ?? []), segment])
  for (const trunk of groups.values()) {
    // Other trunks' runs where they are now, and the runs of routes around cards.
    const near = [
      ...fixed,
      ...banded
        .filter(segment => !trunk.includes(segment))
        .map(segment => ({
          port: portOf(segment),
          bundle: segment.bundle ?? '',
          along: middleOf(segment),
          low: runs.get(segment)!.low,
          high: runs.get(segment)!.high,
        })),
    ]
    // The neighbours by the track their run is on: only those on a track either side of a place can be beside it.
    const tracks = new Map<number, Neighbour[]>()
    for (const other of near) {
      const track = Math.floor(other.along / trackSpacing)
      const list = tracks.get(track)
      if (list) list.push(other)
      else tracks.set(track, [other])
    }
    const members = trunk.map(segment => ({run: runs.get(segment)!, port: portOf(segment), bundle: segment.bundle ?? ''}))
    // Beside another's run (`hiding`: only one drawn differently, which it would hide or be hidden under).
    const close = (position: number, hiding = false) => {
      const track = Math.floor(position / trackSpacing)
      const candidates = [track - 1, track, track + 1].flatMap(index => tracks.get(index) ?? [])
      return members.some(({run, port, bundle}) =>
        candidates.some(
          other =>
            other.port !== port &&
            (!hiding || other.bundle !== bundle) &&
            Math.abs(other.along - position) < trackSpacing - 0.01 &&
            Math.min(other.high, run.high) - Math.max(other.low, run.low) > 2,
        ),
      )
    }
    const now = Math.min(...trunk.map(middleOf))
    // Every member at the trunk's place (the earliest of them), or the whole trunk moved off a neighbour's run.
    const place = (position: number, alike = false) =>
      trunk.every(segment => Math.abs(middleOf(segment) - position) < 0.01 || moveRun(ctx, segment, position, {alike}))
    if (!close(now)) {
      place(now)
      continue
    }
    const span = Math.max(...trunk.map(segment => segment.band![1] - segment.band![0]))
    // The nearest places `free` allows first; a few attempts at most, each half a track or more from one that failed (a
    // place that can't be turned in, or that crosses more, fails alike a hair away).
    const search = (free: (position: number) => boolean, alike: boolean) => {
      const failed: number[] = []
      for (let step = trunkMoveStep; step <= span && failed.length < 6; step += trunkMoveStep) {
        for (const position of [now + step, now - step]) {
          if (failed.some(other => Math.abs(other - position) < trackSpacing / 2) || !fitsBands(ctx, trunk, position)) continue
          if (!free(position)) continue
          if (place(position, alike)) return true
          failed.push(position)
        }
      }
      return false
    }
    // Off every neighbour's run; else, off any drawn differently, crossing routes drawn differently if it must (a hidden
    // line is worse than any crossing, which leaves both in sight).
    const moved = search(position => !close(position), false) || (close(now, true) && search(position => !close(position, true), true))
    // No room to move off: the gap must grow by a track.
    if (!moved) ctx.crowding = Math.max(ctx.crowding, trackSpacing)
  }
}

/** The port a route leaves: routes out of one card that are drawn differently leave from ports of their own. */
function portOf(segment: Segment): string {
  const known = ports.get(segment)
  if (known?.start === segment.start) return known.port
  const port = `${segment.start.x.toFixed(1)},${segment.start.y.toFixed(1)}`
  ports.set(segment, {start: segment.start, port})
  return port
}
