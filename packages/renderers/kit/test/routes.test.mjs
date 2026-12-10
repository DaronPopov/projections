import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {
  arrowEnding,
  arrowHead,
  arrowHeadLeadIn,
  arrowHeadLength,
  arrowHeadStrokeWidth,
  briefShape,
  briefSpline,
  cardBox,
  classifyChange,
  comparisonModel,
  createGraphTransition,
  extractionModel,
  drawnEdge,
  gappedBend,
  interpolateSpline,
  layoutGraph,
  lineSpline,
  orthogonalSpline,
  roundedSpline,
  routesCross,
  polylineCrossings,
  polylinesCross,
  sampleSpline,
  sBend,
  scheduleSteps,
  arrowHeadReach,
  cardBorderOutset,
  routeRadius,
  sTurn,
  trackSpacing,
  portInset,
} from '../dist/index.js'
import {
  crowdedRuns,
  diagonalStraights,
  draftingIssues,
  inflections,
  largestDeviation,
  largestKink,
  minimumRadius,
  portIssues,
  sharedCourse,
  straightSegments,
} from './quality.mjs'
import {cardWidths, compare, sizedNodes} from './engine.mjs'
import {keepsTo, layoutBoundaries, ownBoundaries} from '../dist/layout/routing/boundaries.js'

const fixture = async name => JSON.parse(await readFile(new URL(`../../graph/fixtures/${name}.json`, import.meta.url), 'utf8'))
const infrastructure = {compound: ['module', 'resource-group', 'resource']}
const layoutOf = async (extraction, options) => layoutGraph(await sizedNodes(extraction.entities), extraction.relationships, options)
const unit = (a, b) => {
  const length = Math.hypot(b.x - a.x, b.y - a.y)
  return length < 1e-6 ? undefined : {x: (b.x - a.x) / length, y: (b.y - a.y) / length}
}

/** Joins where a route turns abruptly: the tangent leaving one segment differs from the one entering the next. */
function kinks(route) {
  const found = []
  for (let index = 3; index + 1 < route.length; index += 3) {
    const before = unit(route[index - 1], route[index]) ?? unit(route[index - 3], route[index])
    const after = unit(route[index], route[index + 1]) ?? unit(route[index], route[index + 3])
    if (before && after && before.x * after.x + before.y * after.y < Math.cos((10 * Math.PI) / 180)) found.push(route[index])
  }
  return found
}

test('sampled routes cross where one passes through the other at one of its samples, not where they touch or run together', () => {
  const path = (...points) => points.map(([x, y]) => ({x, y}))
  const run = path([-6, 0], [6, 0])
  // A turn that ends on the other's run, between its samples, and carries on across it.
  const turned = path([-3, -6], [-3, -3], [1.5, -3], [1.5, 0], [1.5, 3], [1.5, 6])
  assert.ok(polylinesCross(run, turned))
  assert.ok(polylinesCross(turned, run))
  // One that touches the run and turns back, or runs along it and parts, doesn't cross.
  assert.ok(!polylinesCross(run, path([1.5, -6], [1.5, 0], [4, -3], [5, -6])))
  assert.ok(!polylinesCross(run, path([-6, 0], [0, 0], [3, 0], [4, 2], [5, 4])))
})

test('sampled routes cross where they meet at a sample of each, or along a stretch they share, once, if they leave to the other side', () => {
  const path = (...points) => points.map(([x, y]) => ({x, y}))
  // Perpendicular lines sampled every 3 units: both have a sample where they meet.
  const across = path([-6, 0], [-3, 0], [0, 0], [3, 0], [6, 0])
  const down = path([0, -6], [0, -3], [0, 0], [0, 3], [0, 6])
  assert.deepEqual(polylineCrossings(across, down), [{x: 0, y: 0}])
  assert.deepEqual(polylineCrossings(down, across), [{x: 0, y: 0}])
  // A repeated sample there is still one crossing, and a crossing whose samples either side (on either route) are
  // within an ignored point's radius isn't one, whichever route is given first.
  const repeated = path([-6, 0], [0, 0], [0, 0], [6, 0]),
    vertical = path([0, -6], [0, 0], [0, 6]),
    horizontal = path([-6, 0], [6, 0])
  assert.equal(polylineCrossings(repeated, vertical).length, 1)
  assert.equal(polylineCrossings(vertical, repeated).length, 1)
  assert.deepEqual(polylineCrossings(horizontal, vertical, [{x: 0, y: -6}], 1), [])
  assert.deepEqual(polylineCrossings(vertical, horizontal, [{x: 0, y: -6}], 1), [])
  // Meeting at a shared sample and turning back isn't crossing.
  assert.ok(!polylinesCross(across, path([0, -6], [0, -3], [0, 0], [3, -3], [6, -6])))
  // Joining a run from one side, running along it between its samples and leaving to the other side is one crossing,
  // whichever way either runs; leaving to the side it came from is none.
  const run = path(...Array.from({length: 9}, (_, index) => [3 * index - 12, 0]))
  const through = path([-9, -6], [-6, -3], [-4, 0], [-1, 0], [2, 0], [4, 0], [6, 3], [9, 6])
  const back = path([-9, -6], [-6, -3], [-4, 0], [-1, 0], [2, 0], [4, 0], [6, -3], [9, -6])
  for (const [a, b] of [
    [run, through],
    [through, run],
    [run.toReversed(), through],
    [run, through.toReversed()],
  ]) {
    assert.equal(polylineCrossings(a, b).length, 1)
  }
  assert.ok(!polylinesCross(run, back))
  assert.ok(!polylinesCross(back, run))
})

test('terraform-deployment: lambda.api and lambda.payments sharing a track into subnet.private[0] cross where they part to opposite sides', async () => {
  // As the two routes were drawn when only crossings at a shared sample counted: api joins payments' run from above
  // and leaves it below. Sampled, the shared run's samples differ by rounding.
  const spline = (...points) => points.map(([x, y]) => ({x, y}))
  const api = spline(
    [578, 278.5],
    [578, 288.083],
    [578, 297.667],
    [578, 307.25],
    [578, 318.296],
    [586.954, 327.25],
    [598, 327.25],
    [698.667, 327.25],
    [799.333, 327.25],
    [900, 327.25],
    [911.046, 327.25],
    [920, 336.204],
    [920, 347.25],
    [920, 510.583],
    [920, 673.917],
    [920, 837.25],
    [920, 848.296],
    [928.954, 857.25],
    [940, 857.25],
    [949.667, 857.25],
    [959.333, 857.25],
    [969, 857.25],
    [980.046, 857.25],
    [989, 866.204],
    [989, 877.25],
    [989, 885.5],
    [989, 893.75],
    [989, 902],
    [989, 906.833],
    [989, 911.667],
    [989, 916.5],
  )
  const payments = spline(
    [806, 456.5],
    [806, 583.417],
    [806, 710.333],
    [806, 837.25],
    [806, 848.296],
    [814.954, 857.25],
    [826, 857.25],
    [888.667, 857.25],
    [951.333, 857.25],
    [1014, 857.25],
    [1025.046, 857.25],
    [1034, 866.204],
    [1034, 877.25],
    [1034, 885.5],
    [1034, 893.75],
    [1034, 902],
    [1034, 906.833],
    [1034, 911.667],
    [1034, 916.5],
  )
  assert.ok(routesCross(api, payments, [api.at(-1), payments.at(-1)]))
  assert.ok(routesCross(payments, api, [api.at(-1), payments.at(-1)]))
  // As drawn now, they don't.
  const layout = await layoutOf(await fixture('terraform-deployment-before'), infrastructure)
  const [a, b] = ['api', 'payments'].map(name => layout.routes.get(`references:aws_lambda_function.${name}:aws_subnet.private%5B0%5D`))
  assert.ok(!routesCross(a, b, [a.at(-1), b.at(-1)]))
})

test('rounded orthogonal routes are one smooth chain through every corner of the polyline', () => {
  const polyline = [
    {x: 0, y: 0},
    {x: 0, y: 40},
    {x: 0, y: 40},
    {x: 120, y: 40},
    {x: 120, y: 44},
    {x: 126, y: 44},
    {x: 126, y: 140},
  ]
  const route = roundedSpline(polyline)
  assert.equal((route.length - 1) % 3, 0)
  assert.deepEqual(route[0], polyline[0])
  assert.deepEqual(route.at(-1), polyline.at(-1))
  assert.deepEqual(kinks(route), [])
  // A short jog stays a small wave: no point strays outside the polyline's bounds.
  for (const point of route) assert.ok(point.x >= -1e-9 && point.x <= 126 + 1e-9 && point.y >= -1e-9 && point.y <= 140 + 1e-9)
})

test('compound layouts route every relationship as one smooth curve, with no stitched kinks or stair-steps', async () => {
  for (const name of ['terraform-before', 'terraform-after', 'azure-before', 'azure-after', 'platform-before', 'platform-after']) {
    const layout = await layoutOf(await fixture(name), name.startsWith('platform') ? {compound: true} : infrastructure)
    for (const [id, route] of layout.routes) assert.deepEqual(kinks(route), [], `${name}: ${id}`)
  }
})

const scenarios = [
  ['terraform', infrastructure],
  ['azure', infrastructure],
  ['service-platform', {}],
  ['platform', {compound: true}],
  ['nuget', {orientation: 'horizontal'}],
  ['terraform-deployment', infrastructure],
]
// Scrubbed frame by frame, both ways: every scenario, and the homepage's Infrastructure example, whose crowded gaps hid
// routes under others while they moved.
const scrubbed = scenarios
const axisOf = options => (options.orientation === 'horizontal' ? {x: 1, y: 0} : {x: 0, y: 1})

/** Cards a route passes through (other than its own), or within the router's clearance of. */
function crossedCards(layout, route, own) {
  const samples = sampleSpline(route, 3)
  return [...layout.points.keys()]
    .filter(id => !layout.groups.has(id) && !own.includes(id))
    .filter(id => {
      const point = layout.points.get(id),
        size = layout.sizes.get(id)
      return samples.some(sample => Math.abs(sample.x - point.x) < size.width / 2 + 2 && Math.abs(sample.y - point.y) < size.height / 2 + 2)
    })
}

/** The S a direct route was drawn as (see `RoutePorts.bend`), or undefined for a route around cards. */
function turnOf(route, ports, axis) {
  if (!ports?.bend) return undefined
  const start = route[0],
    end = route.at(-1)
  const span = (end.x - start.x) * axis.x + (end.y - start.y) * axis.y - arrowHeadReach
  return sTurn(start, end, axis, {band: [ports.bend[0], span - ports.bend[1]], track: ports.track ?? 0})
}

/** Whether a route for `edge` keeps to the layout's boundaries round cards (see the kit's `respectsBoundaries`). */
function keepsToBoundaries(layout, edge, route) {
  const boundaries = layoutBoundaries(layout.groups, layout.points, layout.sizes, [])
  const box = id => {
    const point = layout.points.get(id),
      size = layout.sizes.get(id)
    return {x: point.x - size.width / 2, y: point.y - size.height / 2, width: size.width, height: size.height}
  }
  const own = ownBoundaries(boundaries, [box(edge.from), box(edge.to)], [edge.from, edge.to])
  return keepsTo(route, [...boundaries.values()], own)
}

test('every route is drafted: perpendicular stubs, quarter-circle turns as wide as the gap allows, runs square to the layers, one inflection unless cards stand in the way', async () => {
  for (const [name, options] of scenarios) {
    for (const side of ['before', 'after']) {
      const extraction = await fixture(`${name}-${side}`)
      const layout = await layoutOf(extraction, options)
      const axis = axisOf(options)
      for (const edge of extraction.relationships) {
        const route = layout.routes.get(edge.id)
        if (!route) continue
        const label = `${name}-${side} ${edge.id}`
        assert.ok(largestKink(route) < 0.5, `${label}: kink of ${largestKink(route).toFixed(2)}°`)
        // No straight stretch is diagonal, and the route never doubles back against its direction of travel.
        assert.deepEqual(diagonalStraights(route), [], `${label}: diagonal straight`)
        assert.ok(largestDeviation(route, axis) <= 90.5, `${label}: doubles back (${largestDeviation(route, axis).toFixed(1)}°)`)
        // It leaves its source and enters its target perpendicular to their faces.
        const [first] = straightSegments(route.slice(0, 4)),
          [last] = straightSegments(route.slice(-4))
        if (first) {
          assert.ok(Math.abs(first.direction.x * axis.x + first.direction.y * axis.y) > 0.9999, `${label}: tail stub not perpendicular`)
        }
        assert.ok(last && Math.abs(last.direction.x * axis.x + last.direction.y * axis.y) > 0.9999, `${label}: lead not perpendicular`)
        const turn = turnOf(route, layout.ports.get(edge.id), axis)
        // Straight runs and quarter turns of the standard radius, smaller only where a turn uses up a short leg.
        assert.deepEqual(draftingIssues(route, routeRadius), [], label)
        if (turn) {
          // An S's two turns: the standard radius, or half an offset too small for two.
          const expected = Math.min(routeRadius, Math.abs(turn.across) / 2)
          if (turn.band[1] - turn.band[0] >= 2 * expected) {
            assert.ok(
              minimumRadius(route) >= expected - 0.5,
              `${label}: radius ${minimumRadius(route).toFixed(1)} < ${expected.toFixed(1)}`,
            )
          }
        }
        if (inflections(route) <= 1) continue
        // More than one inflection only where a single S between the same ports would cross a card, or not keep to the
        // boundaries round them.
        const single = sBend(route[0], route.at(-1), axis)
        assert.ok(
          !single || crossedCards(layout, single, [edge.from, edge.to]).length || !keepsToBoundaries(layout, edge, single),
          `${label}: needless detour`,
        )
      }
    }
  }
})

test("an S crosses its gap in the gap's middle (shifted only by a track it shares), not against its target", async () => {
  let checked = 0
  for (const [name, options] of scenarios) {
    const extraction = await fixture(`${name}-before`)
    const layout = await layoutOf(extraction, options)
    const axis = axisOf(options)
    for (const edge of extraction.relationships) {
      const route = layout.routes.get(edge.id),
        ports = layout.ports.get(edge.id)
      const turn = route && turnOf(route, ports, axis)
      if (!turn || Math.abs(turn.across) < 2 * turn.radius + 0.5) continue
      // The run across: the one straight stretch square to the axis.
      const run = straightSegments(route).find(segment => Math.abs(segment.direction.x * axis.x + segment.direction.y * axis.y) < 1e-6)
      assert.ok(run, `${name} ${edge.id}: no run across`)
      const along = (run.from.x - route[0].x) * axis.x + (run.from.y - route[0].y) * axis.y
      assert.ok(
        Math.abs(along - turn.middle) < 0.5,
        `${name} ${edge.id}: run at ${along.toFixed(1)}, not its middle ${turn.middle.toFixed(1)}`,
      )
      // Alone in its gap, it crosses at the middle of the room it may turn in.
      if (!ports.track) {
        assert.ok(Math.abs(turn.middle - (turn.band[0] + turn.band[1]) / 2) < 0.5, `${name} ${edge.id}: run off its band's middle`)
      }
      checked++
    }
  }
  assert.ok(checked >= 10, `${checked} routes with a run`)
})

test('routes converging on one card never cross each other', async () => {
  for (const [name, options] of scenarios) {
    for (const side of ['before', 'after']) {
      const extraction = await fixture(`${name}-${side}`)
      const layout = await layoutOf(extraction, options)
      const into = new Map()
      for (const edge of extraction.relationships) {
        if (!layout.routes.has(edge.id)) continue
        into.set(edge.to, [...(into.get(edge.to) ?? []), edge])
      }
      for (const [target, edges] of into) {
        for (let i = 0; i < edges.length; i++) {
          for (let j = i + 1; j < edges.length; j++) {
            const [a, b] = [layout.routes.get(edges[i].id), layout.routes.get(edges[j].id)]
            const shared = edges[i].from === edges[j].from ? [a[0]] : []
            assert.ok(
              !routesCross(a, b, [a.at(-1), b.at(-1), ...shared], shared.length ? 6 : 3),
              `${name}-${side}: into ${target}, ${edges[i].id} crosses ${edges[j].id}`,
            )
          }
        }
        // Ports into one card are distinct.
        const ends = edges.map(edge => layout.routes.get(edge.id).at(-1))
        assert.equal(
          new Set(ends.map(end => `${end.x.toFixed(1)},${end.y.toFixed(1)}`)).size,
          ends.length,
          `${name}-${side}: shared ports into ${target}`,
        )
      }
    }
  }
})

test('while scrubbing, every visible route stays tangent-continuous and never wiggles more than it does at rest', async () => {
  for (const [name, options] of scrubbed) {
    const [before, after] = await Promise.all([fixture(`${name}-before`), fixture(`${name}-after`)])
    for (const [from, to] of [
      [before, after],
      [after, before],
    ]) {
      const model = comparisonModel(from, to, await compare(from, to))
      const transition = await createGraphTransition(model, scheduleSteps(model), {
        ...options,
        widths: await cardWidths(model.entities, true),
      })
      const atRest = new Map()
      for (const layout of transition.layouts) {
        for (const [key, route] of layout.routes) atRest.set(key, Math.max(atRest.get(key) ?? 0, inflections(route)))
      }
      const issues = new Set()
      for (let index = 0; index <= 200; index++) {
        for (const edge of transition(index / 200).edges) {
          if (edge.containment || edge.opacity < 0.05) continue
          const kink = largestKink(edge.points)
          if (kink >= 0.5) issues.add(`${edge.key}: kink ${kink.toFixed(2)}° at ${index / 200}`)
          const allowed = Math.max(1, atRest.get(edge.key) ?? atRest.get(edge.id) ?? 0)
          if (inflections(edge.points) > allowed) issues.add(`${edge.key}: ${inflections(edge.points)} inflections at ${index / 200}`)
          // No frame doubles a route back on itself: no cusp, hairpin or reversal.
          const deviation = largestDeviation(edge.points, axisOf(options))
          if (deviation > 90.5) issues.add(`${edge.key}: doubles back (${deviation.toFixed(0)}°) at ${index / 200}`)
        }
      }
      assert.deepEqual([...issues].slice(0, 8), [], `${name}${from === after ? ' (reverse)' : ''}`)
    }
  }
})

test('while scrubbing, no route runs through a card or along a route drawn differently, either way, every scenario', async () => {
  for (const [name, options] of scrubbed) {
    const [before, after] = await Promise.all([fixture(`${name}-before`), fixture(`${name}-after`)])
    for (const [from, to] of [
      [before, after],
      [after, before],
    ]) {
      const model = comparisonModel(from, to, await compare(from, to))
      const transition = await createGraphTransition(model, scheduleSteps(model), {
        ...options,
        widths: await cardWidths(model.entities, true),
      })
      const issues = new Set()
      for (let index = 0; index <= 200; index++) {
        const frame = transition(index / 200)
        const edges = frame.edges.filter(edge => !edge.containment && edge.opacity > 0.2 && edge.points.length)
        const cards = frame.nodes.filter(node => !node.group && node.opacity > 0.3)
        for (const [at, a] of edges.entries()) {
          // Past the ends, which meet their own cards' faces.
          const course = sampleSpline(a.points, 2).slice(6, -6)
          const through = cards.find(
            card =>
              card.id !== a.fromId &&
              card.id !== a.toId &&
              course.some(point => Math.abs(point.x - card.x) < card.width / 2 - 3 && Math.abs(point.y - card.y) < card.height / 2 - 3),
          )
          if (through) issues.add(`${a.key} through ${through.id} at ${index / 200}`)
          for (const b of edges.slice(at + 1)) {
            if (classifyChange(a) === classifyChange(b)) continue
            const shared = Math.max(sharedCourse(a.points, b.points), sharedCourse(b.points, a.points))
            if (shared > 12) issues.add(`${a.key} on ${b.key} for ${shared} at ${index / 200}`)
          }
        }
      }
      assert.deepEqual([...issues].slice(0, 8), [], `${name}${from === after ? ' (reverse)' : ''}`)
    }
  }
})

test('route morphs pair stretches by position along the route, symmetrically', () => {
  const bend = roundedSpline([
    {x: 0, y: 0},
    {x: 0, y: 100},
    {x: 100, y: 100},
  ])
  const straight = lineSpline({x: 0, y: 0}, {x: 100, y: 100})
  const forward = interpolateSpline(bend, straight, 0.3)
  const backward = interpolateSpline(straight, bend, 0.7)
  assert.equal(forward.length, backward.length)
  forward.forEach((point, index) => assert.ok(Math.hypot(point.x - backward[index].x, point.y - backward[index].y) < 1e-9))
  assert.equal((forward.length - 1) % 3, 0)
  // The bend's corner (half way along it) morphs toward the line's middle, not toward one of its ends.
  const middle = interpolateSpline(bend, straight, 0.5)
  const centre = middle[Math.floor(middle.length / 6) * 3]
  assert.ok(Math.hypot(centre.x - 37.5, centre.y - 62.5) < 20, JSON.stringify(centre))
})

/** The geometry every drawn relationship must have where it meets its arrowhead. */
function arrowIssues(name, drawn, box, tolerance = 1e-6, outset = 0) {
  const issues = []
  const route = drawn.points
  const end = route.at(-1),
    lead = route.at(-4)
  // The shaft ends exactly at the middle of the head's flat base, an arrowhead's length from the tip.
  if (Math.hypot(end.x - drawn.base.x, end.y - drawn.base.y) > tolerance) issues.push(`${name}: shaft ends off the base`)
  if (Math.abs(Math.hypot(drawn.tip.x - drawn.base.x, drawn.tip.y - drawn.base.y) - arrowHeadLength) > 1e-6) {
    issues.push(`${name}: head length`)
  }
  // Its last stretch is straight, collinear with the head's axis, and at least the lead-in long.
  const axis = drawn.direction
  for (const point of route.slice(-4)) {
    const cross = (point.x - drawn.base.x) * axis.y - (point.y - drawn.base.y) * axis.x
    if (Math.abs(cross) > tolerance) issues.push(`${name}: last stretch leaves the head's axis`)
  }
  if (Math.hypot(end.x - lead.x, end.y - lead.y) < arrowHeadLeadIn - outset - tolerance) issues.push(`${name}: lead-in too short`)
  // The head points into the face its tip touches: `outset` outside the box, where the card's border ends.
  const faces = [
    [Math.abs(drawn.tip.y - (box.y - outset)), 0, 1],
    [Math.abs(drawn.tip.y - (box.y + box.height + outset)), 0, -1],
    [Math.abs(drawn.tip.x - (box.x - outset)), 1, 0],
    [Math.abs(drawn.tip.x - (box.x + box.width + outset)), -1, 0],
  ]
  const [distance, nx, ny] = faces.reduce((best, face) => (face[0] < best[0] ? face : best))
  if (distance > 1e-6) issues.push(`${name}: tip off the card's face`)
  if (axis.x * nx + axis.y * ny < 1 - 1e-9) issues.push(`${name}: head not along the face's inward normal`)
  return issues
}

test('arrowheads: the shaft runs straight along the head axis into the middle of the base, for straight, curved and orthogonal routes', () => {
  const box = {x: 100, y: 200, width: 200, height: 84}
  const routes = {
    straight: lineSpline({x: 200, y: 40}, {x: 200, y: 200}),
    // Arrives at an angle: the route must bend into the straight lead-in, not the head.
    curved: [
      {x: 20, y: 20},
      {x: 60, y: 120},
      {x: 180, y: 150},
      {x: 230, y: 200},
    ],
    orthogonal: roundedSpline([
      {x: 40, y: 40},
      {x: 40, y: 150},
      {x: 260, y: 150},
      {x: 260, y: 200},
    ]),
    // Too short a final leg for the lead-in: the route curves earlier.
    'short final leg': roundedSpline([
      {x: 40, y: 40},
      {x: 40, y: 195},
      {x: 260, y: 195},
      {x: 260, y: 200},
    ]),
  }
  for (const [name, route] of Object.entries(routes)) {
    // Touching a border drawn on the box (none outside it), half outside it (a kit card's centred stroke), or wholly outside.
    for (const outset of [0, 0.5, 1]) {
      const ending = arrowEnding(route, box, outset)
      assert.deepEqual(arrowIssues(`${name} (outset ${outset})`, {...ending, points: ending.shaft}, box, 1e-6, outset), [])
      assert.equal((ending.shaft.length - 1) % 3, 0)
      assert.deepEqual(ending.shaft[0], route[0])
    }
  }
  // The head is an equilateral triangle: its inner outline's three sides are equal.
  const head = arrowHead({x: 0, y: 0}, {x: 0, y: 1})
  const corners = [...head.path.matchAll(/(-?[\d.]+),(-?[\d.]+)/gu)].map(match => ({x: Number(match[1]), y: Number(match[2])}))
  const sides = corners.map((point, index) => Math.hypot(point.x - corners[(index + 1) % 3].x, point.y - corners[(index + 1) % 3].y))
  for (const side of sides) assert.ok(Math.abs(side - sides[0]) < 0.02, JSON.stringify(sides))
  // Rounded by the stroke, its tip touches the target and its flat base is an arrowhead's length back.
  assert.ok(Math.abs(corners[0].y + arrowHeadStrokeWidth / 2 - head.tip.y) < 0.01)
  assert.ok(Math.abs(corners[1].y - arrowHeadStrokeWidth / 2 - head.base.y) < 0.01)
})

test('arrowheads stay attached through every frame of every graph scenario, in both directions', async () => {
  const cases = [
    ['terraform', infrastructure],
    ['azure', infrastructure],
    ['platform', {compound: true}],
    ['service-platform', {}],
  ]
  for (const [name, options] of cases) {
    const [before, after] = await Promise.all([fixture(`${name}-before`), fixture(`${name}-after`)])
    for (const [from, to] of [
      [before, after],
      [after, before],
    ]) {
      const model = comparisonModel(from, to, await compare(from, to))
      const transition = await createGraphTransition(model, scheduleSteps(model), {
        ...options,
        widths: await cardWidths(model.entities, true),
      })
      const issues = new Set()
      for (let index = 0; index <= 200; index++) {
        const frame = transition(index / 200)
        const nodes = new Map(frame.nodes.map(node => [node.id, node]))
        for (const edge of frame.edges.filter(
          candidate => !candidate.containment && nodes.has(candidate.fromId) && nodes.has(candidate.toId),
        )) {
          const target = nodes.get(edge.toId)
          if (target.group || nodes.get(edge.fromId).group) continue
          const drawn = drawnEdge(edge, nodes.get(edge.fromId), target)
          const shaft = [...drawn.d.matchAll(/(-?[\d.]+),(-?[\d.]+)/gu)].map(match => ({x: Number(match[1]), y: Number(match[2])}))
          // The drawn path is rounded to hundredths.
          const end = shaft.at(-1),
            previous = shaft.at(-2)
          if (Math.hypot(end.x - drawn.base.x, end.y - drawn.base.y) > 0.01) issues.add(`${edge.key} ends off its base at ${index / 200}`)
          const length = Math.hypot(end.x - previous.x, end.y - previous.y)
          if (length > 0.5 && (drawn.direction.x * (end.x - previous.x) + drawn.direction.y * (end.y - previous.y)) / length < 0.999) {
            issues.add(`${edge.key} enters its head at an angle at ${index / 200}`)
          }
          for (const issue of arrowIssues(
            `${edge.key} at ${index / 200}`,
            {...drawn, points: shaftOf(drawn)},
            cardBox(target),
            0.02,
            cardBorderOutset(),
          )) {
            issues.add(issue)
          }
        }
      }
      assert.deepEqual([...issues].slice(0, 8), [], `${name}${from === after ? ' (reverse)' : ''}`)
    }
  }
})

test('scrubbing never slants a straight run: a route whose morph would is redrawn instead, in both directions', async () => {
  const cases = [
    ['terraform', infrastructure],
    ['azure', infrastructure],
    ['platform', {compound: true}],
    ['service-platform', {}],
  ]
  for (const [name, options] of cases) {
    const [before, after] = await Promise.all([fixture(`${name}-before`), fixture(`${name}-after`)])
    for (const [from, to] of [
      [before, after],
      [after, before],
    ]) {
      const model = comparisonModel(from, to, await compare(from, to))
      const transition = await createGraphTransition(model, scheduleSteps(model), {
        ...options,
        widths: await cardWidths(model.entities, true),
      })
      const issues = new Set()
      for (let index = 0; index <= 100; index++) {
        for (const edge of transition(index / 100).edges) {
          if (edge.containment || edge.opacity < 0.05) continue
          // Cards dragging a route a few units may tilt a long run slightly; a slanted stretch is something else.
          const slanted = diagonalStraights(edge.points).filter(
            segment =>
              segment.length > 12 && Math.min(Math.abs(segment.direction.x), Math.abs(segment.direction.y)) > Math.sin(Math.PI / 60),
          )
          if (slanted.length) issues.add(`${edge.key} at ${index / 100}`)
        }
      }
      assert.deepEqual([...issues].slice(0, 8), [], `${name}${from === after ? ' (reverse)' : ''}`)
    }
  }
})

/** A drawn shaft's control points, recovered from its path (`M` then `C` triples). */
function shaftOf(drawn) {
  return [...drawn.d.matchAll(/(-?[\d.]+),(-?[\d.]+)/gu)].map(match => ({x: Number(match[1]), y: Number(match[2])}))
}

test('diff mode draws the union with the same drafted routes and touching arrowheads, every scenario', async () => {
  for (const [name, options] of scenarios) {
    const [before, after] = await Promise.all([fixture(`${name}-before`), fixture(`${name}-after`)])
    const model = comparisonModel(before, after, await compare(before, after))
    const transition = await createGraphTransition(model, scheduleSteps(model), {
      ...options,
      diffOnly: {},
      widths: await cardWidths(model.entities, true),
    })
    const frame = transition.diff
    const nodes = new Map(frame.nodes.map(node => [node.id, node]))
    const axis = axisOf(options)
    const issues = []
    let drawn = 0
    for (const edge of frame.edges) {
      if (edge.containment || !nodes.has(edge.fromId) || !nodes.has(edge.toId)) continue
      const route = edge.points,
        label = `${name} diff ${edge.key}`
      if (largestKink(route) >= 0.5) issues.push(`${label}: kink`)
      if (diagonalStraights(route).length) issues.push(`${label}: diagonal straight`)
      if (largestDeviation(route, axis) > 90.5) issues.push(`${label}: doubles back`)
      const [last] = straightSegments(route.slice(-4))
      if (!last || Math.abs(last.direction.x * axis.x + last.direction.y * axis.y) < 0.9999) issues.push(`${label}: lead not perpendicular`)
      const target = nodes.get(edge.toId)
      if (target.group || nodes.get(edge.fromId).group) continue
      const arrow = drawnEdge(edge, nodes.get(edge.fromId), target)
      issues.push(...arrowIssues(label, {...arrow, points: shaftOf(arrow)}, cardBox(target), 0.02, cardBorderOutset()))
      drawn++
    }
    assert.ok(drawn > 0, `${name}: no arrows in the diff`)
    assert.deepEqual(issues.slice(0, 8), [], name)
  }
})

/** How the diff draws an edge: a rewired relationship's old route removed and its new one added, else its change. */
const drawn = edge =>
  edge.part === 'before'
    ? 'removed'
    : edge.part === 'after'
      ? 'added'
      : edge.renamed && edge.status === 'unchanged'
        ? 'renamed'
        : edge.status

test("diff mode, as drafted: every stretch an axis-aligned line or a quarter circle at the standard radius, parallel runs a track apart, no crossings among a card's own routes drawn alike", async () => {
  const subjects = [
    ['terraform', infrastructure],
    ['azure', infrastructure],
    ['platform', {compound: true}],
    ['service-platform', {}],
  ]
  for (const [name, options] of subjects) {
    const [before, after] = await Promise.all([fixture(`${name}-before`), fixture(`${name}-after`)])
    const model = comparisonModel(before, after, await compare(before, after))
    const transition = await createGraphTransition(model, scheduleSteps(model), {
      ...options,
      diffOnly: {},
      widths: await cardWidths(model.entities, true),
    })
    const edges = transition.diff.edges.filter(edge => !edge.containment)
    const issues = []
    for (const edge of edges) for (const issue of draftingIssues(edge.points, routeRadius)) issues.push(`${edge.key}: ${issue}`)
    issues.push(...crowdedRuns(edges, trackSpacing))
    for (let i = 0; i < edges.length; i++) {
      for (let j = i + 1; j < edges.length; j++) {
        const [a, b] = [edges[i], edges[j]]
        // Routes drawn differently (a removed one and a plain one) leave from ports of their own rather than hide one
        // under the other, and may cross; routes drawn alike never do.
        if (a.fromId !== b.fromId || drawn(a) !== drawn(b)) continue
        const shared = [a.points[0], b.points[0], ...(a.toId === b.toId ? [a.points.at(-1), b.points.at(-1)] : [])]
        if (routesCross(a.points, b.points, shared, 6)) issues.push(`${a.key} crosses ${b.key}, which leaves the same card`)
      }
    }
    assert.deepEqual(issues.slice(0, 8), [], name)
  }
})

const length = (axis, size) => (axis.y ? size.width : size.height)

test('ports on a side divide it evenly (two routes enter at its thirds), clear of its corners, in the order the routes come from; a lone route meets the middle', async () => {
  for (const [name, options] of scenarios) {
    const axis = axisOf(options)
    const across = point => (axis.y ? point.x : point.y)
    const [before, after] = await Promise.all([fixture(`${name}-before`), fixture(`${name}-after`)])
    const model = comparisonModel(before, after, await compare(before, after))
    const transition = await createGraphTransition(model, scheduleSteps(model), {
      ...options,
      diffOnly: {},
      widths: await cardWidths(model.entities, true),
    })
    const layouts = [
      ['before', await layoutOf(before, options), before.relationships],
      ['after', await layoutOf(after, options), after.relationships],
      [
        'diff',
        transition.layouts[0],
        transition.diff.edges
          .filter(edge => !edge.containment)
          .map(edge => ({id: edge.key, from: edge.fromId, to: edge.toId, drawn: drawn(edge)})),
      ],
    ]
    for (const [label, layout, edges] of layouts) {
      const into = new Map()
      for (const edge of edges) {
        const route = layout.routes.get(edge.id)
        if (!route || layout.groups.has(edge.to)) continue
        into.set(edge.to, [...(into.get(edge.to) ?? []), {edge, route}])
      }
      for (const [target, list] of into) {
        const point = layout.points.get(target),
          size = layout.sizes.get(target)
        // In the order the routes come from: two routes stand, where the later of them turns for its port, in the order
        // of their ports (for direct routes turning in one gap: where they leave their sources). Routes still on one leg
        // there (from one source, or down one corridor) may take either order, and two drawn differently that cross in
        // the diff have none.
        const along = spot => spot.x * axis.x + spot.y * axis.y
        const turning = route => {
          const port = across(route.at(-1))
          const legs = straightSegments(route).filter(
            segment =>
              Math.abs(segment.direction.x * axis.x + segment.direction.y * axis.y) > 0.9999 && Math.abs(across(segment.from) - port) > 0.5,
          )
          return along(legs.length ? legs.at(-1).to : route[0])
        }
        const at = (route, level) => across(sampleSpline(route, 3).find(spot => along(spot) >= level - 1e-6) ?? route.at(-1))
        const ports = list.map(({route}) => across(route.at(-1)))
        const issues = portIssues(
          ports.toSorted((a, b) => a - b),
          across(point),
          length(axis, size),
          length(axis, size) / (ports.length + 1),
          portInset,
        )
        for (const [i, p] of list.entries()) {
          for (const q of list.slice(i + 1)) {
            // In diff mode, routes drawn differently may cross (see the diff drafting test); none else may, anywhere: an
            // order sampled where the later turns can't see a crossing before it.
            const shared = [p.route.at(-1), q.route.at(-1), ...(p.edge.from === q.edge.from ? [p.route[0]] : [])]
            if (routesCross(p.route, q.route, shared, shared.length > 2 ? 6 : 3)) {
              if (p.edge.drawn === q.edge.drawn) issues.push(`${p.edge.id} crosses ${q.edge.id}`)
              continue
            }
            const level = Math.max(turning(p.route), turning(q.route))
            const order = at(p.route, level) - at(q.route, level)
            if (Math.abs(order) > 0.5 && Math.sign(order) !== Math.sign(across(p.route.at(-1)) - across(q.route.at(-1)))) {
              issues.push(`${p.edge.id} and ${q.edge.id} not in the order they come from`)
            }
          }
        }
        const sideLength = length(axis, size)
        // As far apart as the side allows: its equal parts, or as many as fit between the corners' insets.
        const sorted = ports.toSorted((a, b) => a - b)
        const step = Math.min(sideLength / (ports.length + 1), (sideLength - 2 * portInset) / (ports.length - 1))
        if (ports.length > 1 && Math.abs(sorted[1] - sorted[0] - step) > 0.5) {
          issues.push(`spacing ${(sorted[1] - sorted[0]).toFixed(1)}, not ${step.toFixed(1)}`)
        }
        assert.deepEqual(issues, [], `${name} ${label}: into ${target}`)
      }
    }
  }
})

test('morphs that would meet are redrawn alike whichever way the move runs', async () => {
  const {hiddenMorphs} = await import('../dist/graph-transition/hidden-morphs.js')
  // One card above three: B's route sweeps from x -40 to +40, across A's (at -20) and C's (at +20), which hold still.
  const line = x => [
    {x, y: 20},
    {x, y: 50},
    {x, y: 70},
    {x, y: 100},
  ]
  const points = new Map([
    ['S', {x: 0, y: 0}],
    ['T1', {x: -20, y: 120}],
    ['T2', {x: 0, y: 120}],
    ['T3', {x: 20, y: 120}],
  ])
  const layout = b => ({
    points,
    ports: new Map(),
    routes: new Map([
      ['A', line(-20)],
      ['B', line(b)],
      ['C', line(20)],
    ]),
  })
  const ends = new Map([
    ['A', {from: 'S', to: 'T1'}],
    ['B', {from: 'S', to: 'T2'}],
    ['C', {from: 'S', to: 'T3'}],
  ])
  // Every route changed, each drawn its own way: no rule but the order picks one of a pair.
  const drawings = new Map([
    ['A', 'added'],
    ['B', 'modified'],
    ['C', 'removed'],
  ])
  const mixes = Array.from({length: 19}, (_, index) => (index + 1) / 20)
  const forward = hiddenMorphs(layout(-40), layout(40), ends, {x: 0, y: 1}, drawings, new Set(), mixes)
  const reverse = hiddenMorphs(layout(40), layout(-40), ends, {x: 0, y: 1}, drawings, new Set(), mixes)
  assert.deepEqual([...forward].toSorted(), ['B'], 'the route meeting both is redrawn, not one it meets')
  assert.deepEqual([...reverse].toSorted(), [...forward].toSorted())
})

test('routes from different cards never run along one another, a corridor around a row of cards neither', async () => {
  // Two cards over a row: one's routes fan out to the row, the other's one route (into a block under the row) runs a
  // corridor between the row's cards. It turns into the corridor on a track of its own, not along the first card's runs,
  // where the two would read as one line.
  const extraction = await fixture('release-channels')
  const layout = await layoutOf(extraction)
  const from = new Map(extraction.relationships.map(relationship => [relationship.id, relationship.from]))
  const routes = [...layout.routes].filter(([id]) => from.has(id))
  const issues = new Set()
  for (const [at, [a, route]] of routes.entries()) {
    for (const [b, other] of routes.slice(at + 1)) {
      if (from.get(a) === from.get(b)) continue
      const shared = Math.max(sharedCourse(route, other), sharedCourse(other, route))
      if (shared > 12) issues.add(`${from.get(a)} and ${from.get(b)}: ${shared}`)
    }
  }
  assert.deepEqual([...issues], [])
})

test('a route crosses the cards its course passes through, not those it leaves, reaches or only grazes', async () => {
  const kit = await import('../dist/index.js')
  const card = (id, x, y) => ({id, x, y, width: 100, height: 40})
  const cards = [card('from', 0, 0), card('middle', 0, 100), card('aside', 200, 100), card('to', 0, 200)]
  assert.deepEqual(kit.crossedCards(lineSpline({x: 0, y: 20}, {x: 0, y: 180}), cards, ['from', 'to']), ['middle'])
  // Along a card's face, inside the margin a route may touch, it crosses nothing.
  assert.deepEqual(kit.crossedCards(lineSpline({x: 151, y: 20}, {x: 151, y: 180}), cards, ['from', 'to']), [])
})

test('routes from different cards of one boundary run a track apart, beside a boundary laid out on its own', async () => {
  // Senders in one package boundary, each speaking a channel in the layer below; a taller gateway package beside it,
  // laid out on its own, puts a card level with the gap under the senders. That card ends no gap but those its routes
  // pass: a sender whose route runs nowhere near it turns in the whole gap, a track from one whose route passes it.
  const extraction = await fixture('boundary-transports')
  const model = extractionModel(extraction)
  const transition = await createGraphTransition(model, [], {
    compound: ['module', 'package'],
    widths: await cardWidths(model.entities),
  })
  const [layout] = transition.layouts
  const from = new Map(extraction.relationships.map(relationship => [relationship.id, relationship.from]))
  const holder = new Map(extraction.relationships.filter(row => row.kind === 'contains').map(row => [row.to, row.from]))
  const routes = [...layout.routes]
    .filter(([id]) => from.has(id) && holder.get(from.get(id)) === 'package:@acme/client')
    .map(([key, points]) => ({key, points}))
  // Each route's runs across the layers: straight stretches level along the way.
  const runs = points =>
    Array.from({length: Math.floor((points.length - 1) / 3)}, (_, index) => [points[index * 3], points[index * 3 + 3]])
      .filter(([p, q]) => Math.abs(p.y - q.y) < 0.01 && Math.abs(p.x - q.x) > 2)
      .map(([p, q]) => ({y: p.y, low: Math.min(p.x, q.x), high: Math.max(p.x, q.x)}))
  const issues = []
  for (const [at, a] of routes.entries()) {
    for (const b of routes.slice(at + 1)) {
      if (from.get(a.key) === from.get(b.key)) continue
      // Runs closer than a track whose ends come within their turns of each other read as one line from either card.
      for (const p of runs(a.points)) {
        for (const q of runs(b.points)) {
          const apart = Math.max(p.low, q.low) - Math.min(p.high, q.high)
          if (Math.abs(p.y - q.y) < trackSpacing && apart < 2 * routeRadius) issues.push(`${a.key} and ${b.key}`)
        }
      }
    }
  }
  assert.deepEqual(issues, [])
})

test('an S whose last turn stops within half a unit of its lead-in keeps its radius: the lead-in runs on from the turn', () => {
  // A 49-unit span whose S's middle sits 28.5 along it, so its last turn of 20 stops half a unit short of the lead-in.
  const route = sBend({x: 367, y: 86}, {x: 301, y: 26}, {x: -1, y: 0})
  assert.ok(minimumRadius(route) >= routeRadius - 0.5, `radius ${minimumRadius(route).toFixed(1)}`)
  assert.deepEqual(draftingIssues(route, routeRadius), [])
  assert.ok(largestKink(route) < 0.5)
})

test("a track beyond room for two full turns is kept: the turn toward it meets the route's start or its lead-in", () => {
  // A 49-unit span (as the database's rank gap) with runs a track apart: the run moves, its near turn tightening.
  for (const track of [-10, 10]) {
    const route = sBend({x: 0, y: 0}, {x: 60, y: 66}, {x: 0, y: 1}, {track})
    const turn = sTurn({x: 0, y: 0}, {x: 60, y: 66}, {x: 0, y: 1}, {track})
    assert.ok(Math.abs(turn.middle - (28.5 + track)) < 0.01, `track ${track}: middle ${turn.middle}`)
    assert.deepEqual(draftingIssues(route, routeRadius), [], `track ${track}`)
  }
})

/** Where a route runs off the line it starts on (x = its start's), along y: the span its S takes. */
function shiftSpan(route) {
  const off = sampleSpline(route, 0.25).filter(point => Math.abs(point.x - route[0].x) > 0.01 && Math.abs(point.x - route.at(-1).x) > 0.01)
  return [Math.min(...off.map(point => point.y)), Math.max(...off.map(point => point.y))]
}

test('a small shift is a brief S: two bends and a short slant, not two tiny quarter turns', () => {
  // A shift of 6, far under the 40 two full turns need: bends of the standard radius, a slant between them.
  const route = sBend({x: 0, y: 0}, {x: 6, y: 120}, {x: 0, y: 1})
  const turn = sTurn({x: 0, y: 0}, {x: 6, y: 120}, {x: 0, y: 1})
  assert.ok(turn.brief, 'a brief S')
  assert.ok(Math.abs(minimumRadius(route) - routeRadius) < 0.5, `radius ${minimumRadius(route).toFixed(1)}`)
  assert.equal(straightSegments(route).filter(({direction}) => Math.abs(direction.x) > 0.01).length, 1, 'one slant')
  assert.deepEqual(draftingIssues(route, routeRadius), [])
  assert.ok(largestKink(route) < 0.5)
  // Centred in its gap: the shift happens about the middle of the span before the lead-in.
  const [from, to] = shiftSpan(route)
  assert.ok(Math.abs((from + to) / 2 - turn.middle) < 0.5, `centred at ${((from + to) / 2).toFixed(1)}, not ${turn.middle.toFixed(1)}`)
  // A jog in any orthogonal course is drawn the same way, centred on the jog.
  const course = orthogonalSpline([
    {x: 0, y: 0},
    {x: 0, y: 60},
    {x: 8, y: 60},
    {x: 8, y: 140},
  ])
  const [low, high] = shiftSpan(course)
  assert.ok(Math.abs((low + high) / 2 - 60) < 0.5 && high - low < 2 * routeRadius, `${low.toFixed(1)}–${high.toFixed(1)}`)
  assert.deepEqual(draftingIssues(course, routeRadius), [])
})

test('a brief S stays brief in a tall gap: its length along depends on the shift, never on the room', () => {
  const spans = [120, 600].map(height => shiftSpan(sBend({x: 0, y: 0}, {x: 4, y: height}, {x: 0, y: 1})))
  const [short, tall] = spans.map(([from, to]) => to - from)
  assert.ok(Math.abs(short - tall) < 0.01, `${short.toFixed(2)} and ${tall.toFixed(2)}`)
  assert.ok(tall < 2 * routeRadius, `${tall.toFixed(1)} along`)
  // Longer along for a larger shift, and never past two full turns, however near to them.
  const extents = [1, 4, 12, 24, 39.9].map(shift => briefShape(shift).extent)
  assert.ok(
    extents.every((extent, index) => index === 0 || extent > extents[index - 1]),
    extents.join(', '),
  )
  assert.ok(
    extents.every(extent => extent <= 2 * routeRadius + 0.01),
    extents.join(', '),
  )
  // As the shift nears two full turns, the bends become quarter turns and the slant goes: no jump at the threshold.
  const nearly = briefShape(2 * routeRadius - 0.02)
  assert.ok(Math.abs(nearly.angle - Math.PI / 2) < 0.05 && nearly.slant < 0.1, `${nearly.angle}, ${nearly.slant}`)
})

test('a shift of two full turns or more turns at quarter turns, and a short band tightens a brief S, never stretches it', () => {
  for (const shift of [2 * routeRadius, 60]) {
    const route = sBend({x: 0, y: 0}, {x: shift, y: 120}, {x: 0, y: 1})
    assert.equal(sTurn({x: 0, y: 0}, {x: shift, y: 120}, {x: 0, y: 1}).brief, undefined, `shift ${shift}`)
    assert.deepEqual(diagonalStraights(route), [], `shift ${shift}`)
    assert.deepEqual(draftingIssues(route, routeRadius), [], `shift ${shift}`)
  }
  // A band of 16 holds no full brief S for a shift of 10 (which needs about 30): its bends tighten to fit inside it.
  const turn = sTurn({x: 0, y: 0}, {x: 10, y: 120}, {x: 0, y: 1}, {band: [50, 66]})
  assert.ok(turn.brief && turn.brief.extent <= 16 + 0.01 && turn.radius < routeRadius, JSON.stringify(turn))
  const [from, to] = shiftSpan(gappedBend({x: 0, y: 0}, {x: 10, y: 120}, {x: 0, y: 1}, 50, 66))
  assert.ok(from >= 50 - 0.01 && to <= 66 + 0.01, `${from.toFixed(1)}–${to.toFixed(1)}`)
})

test('the drafting check takes a brief S, but not a long swoop or a straight diagonal', () => {
  const shape = briefShape(6)
  const brief = briefSpline({x: 0, y: 0}, {x: 0, y: 1}, {x: 1, y: 0}, shape)
  assert.deepEqual(draftingIssues(brief, routeRadius), [])
  // The same bends with a slant stretched down a tall gap: a swoop.
  const swoop = briefSpline({x: 0, y: 0}, {x: 0, y: 1}, {x: 1, y: 0}, {...shape, slant: 80})
  assert.notDeepEqual(draftingIssues(swoop, routeRadius), [])
  assert.notDeepEqual(draftingIssues(lineSpline({x: 0, y: 0}, {x: 6, y: 120}), routeRadius), [])
})

test('a wide offset in a short gap, and a diagonal leg in a course, are still straight runs and quarter turns', () => {
  // A wide offset in a short gap the whole span: each turn takes the room it has, meeting the start and the lead-in.
  const short = sBend({x: 0, y: 0}, {x: 120, y: 40}, {x: 0, y: 1})
  assert.deepEqual(draftingIssues(short, routeRadius), [])
  // A diagonal leg in a course is drawn as two legs, one turn between them.
  const course = orthogonalSpline([
    {x: 0, y: 0},
    {x: 0, y: 40},
    {x: 100, y: 140},
    {x: 100, y: 200},
  ])
  assert.deepEqual(draftingIssues(course, routeRadius), [])
  assert.deepEqual(diagonalStraights(course), [])
})

test('routes keep to the boundaries round cards: through the gaps between them, never along or through one that holds neither end', async () => {
  const compound = [...scenarios.filter(([, options]) => options.compound), ['subnet-tiers', infrastructure]]
  let checked = 0
  for (const [name, options] of compound) {
    for (const side of ['before', 'after']) {
      const extraction = await fixture(`${name}-${side}`)
      const layout = await layoutOf(extraction, options)
      for (const edge of extraction.relationships) {
        const route = layout.routes.get(edge.id)
        if (!route || layout.groups.has(edge.from) || layout.groups.has(edge.to)) continue
        assert.ok(keepsToBoundaries(layout, edge, route), `${name}-${side} ${edge.id}: does not keep to the boundaries`)
        checked++
      }
    }
  }
  assert.ok(checked > 100, `only ${checked} routes checked`)
})

test("routes enter a card beside its boundary's heading, never across it", async () => {
  const {entity, extraction, relationship} = await import('./engine.mjs')
  const member = id => relationship(`contains:${id}`, 'module.network', id, 'contains')
  const before = extraction(
    'architecture/v0',
    [entity('module.network', 'module'), entity('gateway', 'resource'), entity('subnet', 'resource'), entity('table', 'resource')],
    [
      member('subnet'),
      member('table'),
      relationship('gateway->subnet', 'gateway', 'subnet'),
      relationship('table->subnet', 'table', 'subnet'),
    ],
  )
  const nodes = (await sizedNodes(before.entities)).map(node => (node.id === 'module.network' ? {...node, heading: 150} : node))
  const layout = await layoutGraph(nodes, before.relationships, {compound: ['module']})
  const boundaries = layoutBoundaries(layout.groups, layout.points, layout.sizes, nodes)
  const heading = boundaries.get('module.network')?.heading
  assert.ok(heading, 'the boundary has a heading')
  const route = layout.routes.get('gateway->subnet')
  const card = layout.points.get('subnet')
  // The subnet stands under the heading: the route enters its top right of it, and keeps clear of it.
  assert.ok(card.x - layout.sizes.get('subnet').width / 2 < heading.x + heading.width, 'the card stands under the heading')
  assert.ok(route.at(-1).x > heading.x + heading.width, `enters at ${route.at(-1).x.toFixed(1)}, under the heading`)
  const own = ownBoundaries(
    boundaries,
    [],
    ['gateway', 'subnet'].flatMap(id => (layout.groups.has(id) ? [id] : [])),
  )
  own.add(boundaries.get('module.network'))
  assert.ok(keepsTo(route, [...boundaries.values()], own), 'crosses the heading')
})
