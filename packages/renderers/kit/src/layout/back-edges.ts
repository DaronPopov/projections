// Back edges: from a source's out face round the layers between to its target's out face, beside every card on the way.
import {arrowHeadReach} from '../arrowhead.js'
import type {Point} from '../edge-arrows.js'
import {orthogonalSpline} from '../routes/orthogonal.js'
import {routeRadius} from '../routes/s-bend.js'
import {joinSplines, lineSpline, sampleSpline, type Spline} from '../splines.js'
import {compareIds, type LayoutEdge} from './model.js'
import {edgeNodeSpacing} from './placement.js'
import {cyclePorts, type Centred, type CycleRouting, type Frame} from './cycle-frame.js'
import {enterPorts, leavePorts} from './back-edge-ports.js'
import {jogPast, laneSpacing, leaveDepth, obstacles, onWay, returnRun, runPast, type Jog, type Obstacles} from './back-edge-runs.js'

/** The lane between runs at `high` and `low`: past every card, boundary, route and lane alongside, with room to turn. */
function laneBeside(found: Obstacles, frame: Frame, high: number, low: number, least: number, lanes: readonly Lane[]): number {
  let lane = least
  for (const wall of found.walls) {
    if (wall.a1 > high - routeRadius && wall.a0 < low + routeRadius) lane = Math.max(lane, wall.c1 + edgeNodeSpacing)
  }
  for (const course of found.courses.values()) {
    for (const point of course) {
      if (frame.along(point) > high && frame.along(point) < low) lane = Math.max(lane, frame.across(point) + laneSpacing)
    }
  }
  for (const other of lanes) if (other.a1 > high && other.a0 < low) lane = Math.max(lane, other.lane + laneSpacing)
  return lane
}

interface Lane {
  lane: number
  a0: number
  a1: number
}

/**
 * Routes each back edge: it leaves its source's out face as the source's other relationships of its bundle do, runs
 * through the gap after the source's layer to a lane beside every card the layers between hold, back along it, and
 * through the gap after the target's layer to enter the target's out face near its corner toward the lanes, its
 * arrowhead pointing against the layers. Runs keep clear of cards and off other routes' courses; back edges leaving one
 * card drawn alike share their run, and those spanning fewer layers take the inner lanes. Returns how far across and
 * along the layers they reach.
 */
export function routeBackEdges(input: CycleRouting, frame: Frame): {across: number; along: number} {
  const {routes, ports} = input
  const {at, across, span} = frame
  // Most layouts have no cycle: nothing to sample or route.
  if (!input.back.length) return {across: -Infinity, along: -Infinity}
  const found = obstacles(input, frame)
  const leaving = leavePorts(input, frame)
  const ordered = byReach(input.back, input, frame)
  const entering = enterPorts(ordered, leaving, frame)
  const runs = new Map<string, {low: number; jog: Jog | undefined}>()
  const lanes: Lane[] = []
  let reachAcross = -Infinity,
    reachAlong = -Infinity
  const far = Math.max(...found.walls.map(wall => wall.c1)) + edgeNodeSpacing
  for (const {edge, sourceBox, targetBox} of ordered) {
    const own = new Set([edge.from, edge.to])
    // It leaves from the port its source's relationships of its bundle leave from (see `leavePorts`).
    const leave = leaving.get(edge.from)?.get(edge.bundle ?? '') ?? 0
    // It enters the target's out face at its own port (see `enterPorts`).
    const enter = entering.get(edge) ?? 0
    const start = {a: span(sourceBox).a1, c: across(sourceBox) + leave},
      end = {a: span(targetBox).a1, c: across(targetBox) + enter}
    // Back edges leaving one card drawn alike share their run, as one trunk, and part at their lanes.
    const trunk = `${edge.from}\u0000${edge.bundle ?? ''}`
    const known = runs.get(trunk)
    // The target's run lies before the source's, with room for the lane's two turns. Only its target is its own there:
    // the run passes its source like any other card.
    const back = returnRun(found, frame, end, far, new Set([edge.to]), known ? known.low - 2 * routeRadius : Infinity)
    const high = back.along
    const low = known?.low ?? runPast(found, frame, Math.max(start.a + leaveDepth, high + 2 * routeRadius), leaveDepth, start.c, far, own)
    const jog = known ? known.jog : jogPast(found, start, start.a + leaveDepth, low, own)
    runs.set(trunk, {low, jog})
    // Both ways jogging, the way back to the target takes the outer column: the source's turns inside it, uncrossed.
    if (jog && back.jog && back.jog.across < jog.across + laneSpacing) {
      const column = jog.across + laneSpacing
      if (!onWay(found, column, back.jog.along, high, new Set([edge.to])).length) back.jog = {...back.jog, across: column}
    }
    const least = Math.max(start.c, end.c, jog?.across ?? -Infinity, back.jog?.across ?? -Infinity) + 2 * routeRadius
    const lane = laneBeside(found, frame, high, low, least, lanes)
    lanes.push({lane, a0: high, a1: low})
    const lead = at(end.a + arrowHeadReach, end.c)
    const route = joinSplines(
      cornered([
        at(start.a, start.c),
        ...(jog ? [at(jog.along, start.c), at(jog.along, jog.across)] : []),
        at(low, jog?.across ?? start.c),
        at(low, lane),
        at(high, lane),
        at(high, back.jog?.across ?? end.c),
        ...(back.jog ? [at(back.jog.along, back.jog.across), at(back.jog.along, end.c)] : []),
        lead,
      ]),
      lineSpline(lead, at(end.a, end.c)),
    )
    routes.set(edge.id, route)
    found.courses.set(edge.id, sampleSpline(route, 3))
    ports.set(edge.id, cyclePorts(route, sourceBox, targetBox))
    reachAcross = Math.max(reachAcross, lane)
    reachAlong = Math.max(reachAlong, low)
  }
  return {across: reachAcross, along: reachAlong}
}

/** Back edges whose cards are laid out, with their cards' boxes, those spanning fewer layers first, then by place and ID. */
function byReach(
  back: readonly LayoutEdge[],
  input: CycleRouting,
  frame: Frame,
): {edge: LayoutEdge; sourceBox: Centred; targetBox: Centred; reach: number}[] {
  return back
    .flatMap(edge => {
      const sourceBox = input.boxes.get(edge.from),
        targetBox = input.boxes.get(edge.to)
      return sourceBox && targetBox ? [{edge, sourceBox, targetBox, reach: frame.span(sourceBox).a1 - frame.span(targetBox).a1}] : []
    })
    .toSorted(
      (a, b) =>
        a.reach - b.reach ||
        frame.span(a.sourceBox).c0 - frame.span(b.sourceBox).c0 ||
        compareIds(a.edge.from, b.edge.from) ||
        compareIds(a.edge.to, b.edge.to) ||
        compareIds(a.edge.kind, b.edge.kind) ||
        compareIds(a.edge.id, b.edge.id),
    )
}

/**
 * An orthogonal route drawn as every route is (`orthogonalSpline`): each corner a quarter turn of `routeRadius` or as
 * much as its legs allow. The route's last leg then runs straight into the arrowhead's lead-in, which a transition
 * morphs apart from the rest (see `morphRoute`).
 */
function cornered(polyline: readonly Point[]): Spline {
  return orthogonalSpline(polyline)
}
