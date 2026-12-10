// Gap centring where a route's shape is not the grid's: an S's crossing run, and the port an arrow ends at.
import type {ArrowBox, Point} from '../edge-arrows.js'
import {portInset} from '../routes/ports.js'
import {shortestStretch, sTurn, type RouteOptions} from '../routes/s-bend.js'
import {gapTolerance} from './constants.js'
import {gapLine, sideOf, type BoundaryGap, type GapRun} from './gaps.js'

/**
 * Gap centring for an S (see `sBend`) from `start` to `end` along `axis`: the options that put its middle on the
 * centre line (or lane, in `lanes`) of the gap it crosses between its ends' boundaries, and its crossing run there,
 * the straight stretch between its two turns; undefined where no gap lies between its ends, or the S can't turn there.
 * An S whose two shallow arcs meet, with no straight stretch between them, is centred but has no `runs`. Of several
 * gaps, it is centred on the one nearest its middle, and reports a run in every gap its straight stretch passes
 * through; where that stretch passes through a gap off the gap's line (gaps along it with different centres), no one
 * S can honour them all, and it is `deferred` to the grid search, which places each leg on its own gap's line; so is
 * an S whose band can't hold its middle on the gap's line.
 */
export function centredS(
  start: Point,
  end: Point,
  axis: Point,
  options: RouteOptions,
  {gaps, lanes}: {gaps: readonly BoundaryGap[]; lanes: ReadonlyMap<string, number>},
): {options: RouteOptions; runs: GapRun[]; deferred?: boolean} | undefined {
  const turn = sTurn(start, end, axis, options)
  if (!turn) return undefined
  const across = axis.x === 0 ? 'y' : 'x'
  const along = across === 'x' ? 'y' : 'x'
  const sign = axis[across]
  const runFrom = Math.min(start[along], end[along]),
    runTo = Math.max(start[along], end[along])
  const now = start[across] + sign * turn.middle
  const candidates = gaps.flatMap(gap => {
    const line = gapLine(gap, lanes)
    const from = Math.max(gap.from, runFrom),
      to = Math.min(gap.to, runTo)
    if (gap.across !== across || (line - start[across]) * sign <= 0 || (end[across] - line) * sign <= 0 || to <= from) return []
    return [{gap, line, from, to}]
  })
  const nearest = candidates.toSorted((p, q) => Math.abs(p.line - now) - Math.abs(q.line - now))[0]
  if (!nearest) return undefined
  const centred = {...options, track: (options.track ?? 0) + (nearest.line - now) * sign}
  // Kept only where the S can turn there: its band may hold its middle elsewhere.
  const moved = sTurn(start, end, axis, centred)
  if (!moved || Math.abs(start[across] + sign * moved.middle - nearest.line) > gapTolerance) return {options, runs: [], deferred: true}
  // The straight run between the turns: each quarter turn rises its radius across the S, so the run spans the rest.
  const [rise, fall] = moved.radii
  const travel = Math.sign(end[along] - start[along])
  const entry = start[along] + travel * rise,
    exit = end[along] - travel * fall
  if (Math.abs(end[along] - start[along]) - rise - fall <= shortestStretch) return {options: centred, runs: []}
  const runs: GapRun[] = []
  for (const gap of gaps) {
    const from = Math.max(gap.from, Math.min(entry, exit)),
      to = Math.min(gap.to, Math.max(entry, exit))
    if (gap.across !== across || nearest.line <= gap.low || nearest.line >= gap.high || to <= from) continue
    if (Math.abs(gapLine(gap, lanes) - nearest.line) > gapTolerance) return {options: centred, runs: [], deferred: true}
    runs.push({
      gap: gap.id,
      across,
      at: nearest.line,
      from,
      to,
      ends: [
        {along: entry, side: sideOf(start[across] - nearest.line)},
        {along: exit, side: sideOf(end[across] - nearest.line)},
      ],
    })
  }
  return {options: centred, runs}
}

/**
 * Port alignment, the gap centring rule at an arrow's end: where on `target` the arrow should end so its last run
 * through a gap (the last of `runs`, its `BoxEdge.gaps`) carries on straight into it, without a jog after the gap. That
 * is the point on the target's side facing the run, on the run's line, when the target lies wholly ahead of the run in
 * the direction it travels (from its first end to its second) and the line meets that side at least `portInset` from
 * its corners; undefined otherwise (a target beside or behind it), or for no runs. Ports are the renderer's to choose:
 * route once, then again with this as `ports.end` where there is one.
 */
export function gapAlignedPort(runs: readonly GapRun[] | undefined, target: ArrowBox): Point | undefined {
  const run = runs?.at(-1)
  if (!run) return undefined
  const {across} = run
  const along = across === 'x' ? 'y' : 'x'
  const size = across === 'x' ? 'width' : 'height'
  const length = across === 'x' ? 'height' : 'width'
  if (run.at < target[across] + portInset || run.at > target[across] + target[size] - portInset) return undefined
  const [entry, exit] = run.ends
  const forward = exit.along >= entry.along
  const near = forward ? target[along] : target[along] + target[length]
  if (forward ? near < exit.along : near > exit.along) return undefined
  const face = near
  return across === 'x' ? {x: run.at, y: face} : {x: face, y: run.at}
}
