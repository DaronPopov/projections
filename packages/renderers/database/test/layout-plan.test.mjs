import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, readFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {comparisonModel, extractionModel, scheduleSteps} from '@githubnext/projections-renderer-kit'
import {createNativeEngine} from '@githubnext/projections-engine/native'
// `npm test` compiles src/ (without the browser entry) to this cache directory first.
import {layoutPlan, stackGutter, wrappedRoom} from '../node_modules/.cache/test/layout-plan.js'
import {openingFloorPx} from '@githubnext/projections-renderer-sdk/presentation'
import {createDatabaseDiff} from '../node_modules/.cache/test/diff.js'
import {createDatabaseTransition} from '../node_modules/.cache/test/transition.js'
import {schemaMetrics} from '../node_modules/.cache/test/schema.js'
import {analyse} from '../node_modules/.cache/test/diff-states.js'
import {createTextSizer, defaultChrome} from '../node_modules/.cache/test/text.js'
import {wrapRanks} from '../node_modules/.cache/test/wrapped-ranks.js'
import {raisedLinks} from '../node_modules/.cache/test/links-view.js'
import {selfLoopRoom} from '../node_modules/.cache/test/links.js'

const floor = openingFloorPx / defaultChrome.smallestText
// Lanes a link each, and lanes a target row each (fewer, or as many).
const demand = (ranks, lanes, targets = lanes) => ({
  ranks,
  need: 0,
  lanes: sharing => (sharing === 'link' ? lanes : targets),
  floor,
  selfLoops: false,
})

test('the layout plan: ranked columns where the ranks fit, a stack while its lanes are no wider than half its cards, else wrapped ranks', () => {
  assert.equal(layoutPlan(1280, demand(4, 30)).mode, 'columns')
  // Seven ranks don't fit a desktop frame: a stack with a modest gutter serves, read by scrolling.
  const stacked = layoutPlan(1280, demand(7, 10))
  assert.equal(stacked.mode, 'stack')
  assert.equal(stacked.gutter, stackGutter(10))
  assert.equal(stacked.sharing, 'link')
  // Too many lanes for a stack a link each, but its links reference a few rows: a lane for each of those serves.
  const shared = layoutPlan(588, demand(9, 42, 12))
  assert.deepEqual([shared.mode, shared.sharing, shared.gutter], ['stack', 'target', stackGutter(12)])
  // A 390px phone's drawing: up to 8 lanes, a third of it, still stack; 9 or more would be mostly lines, so they wrap.
  assert.equal(layoutPlan(358, demand(3, 8)).mode, 'stack')
  assert.equal(layoutPlan(358, demand(3, 9)).mode, 'wrapped')
  assert.equal(layoutPlan(358, demand(3, 13)).mode, 'wrapped')
  // A stack whose stages, placed in each other's order, take more lanes than planned is held to the same rule.
  assert.equal(layoutPlan(358, {...demand(3, 8), placedLanes: () => 8}).gutter, stackGutter(8))
  assert.equal(layoutPlan(358, {...demand(3, 8), placedLanes: () => 9}).mode, 'wrapped')
  // A hundred lanes would leave the cards a sliver beside a drawing of lines.
  const wrapped = layoutPlan(1280, demand(7, 100, 60))
  assert.equal(wrapped.mode, 'wrapped')
  assert.ok(wrapped.cardWidth >= schemaMetrics.maxCard)
  // Opened at the floor, a wrapped grid that wide fills the frame across, and no more.
  assert.equal(wrapped.room, wrappedRoom(1280, floor))
  assert.ok(wrapped.room * floor <= 1280 && (wrapped.room + 1) * floor > 1280)
  // A frame where text needs no floor: its own width.
  assert.equal(wrappedRoom(588, 0), 588)
  // A self-loop's room, which the frame adds right of the cards, is kept out of the grid's.
  assert.equal(layoutPlan(1280, {...demand(7, 100, 60), selfLoops: true}).room, wrappedRoom(1280, floor) - selfLoopRoom)
  // Without links, a stack has no gutter.
  assert.equal(layoutPlan(1280, demand(7, 0)).mode, 'stack')
})

const read = name => JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), 'utf8'))
/** A schema from make-large-schema.mjs (deterministic), too large to check in: a hundred-odd tables that wrap. */
const generated = (...args) => {
  const out = join(mkdtempSync(join(tmpdir(), 'large-schema-')), 'schema.json')
  const script = fileURLToPath(new URL('../fixtures/make-large-schema.mjs', import.meta.url))
  execFileSync(process.execPath, [script, ...args, '--out', pathToFileURL(out).href])
  return JSON.parse(readFileSync(out, 'utf8'))
}
const hundred = generated('--tables', '100')
const overlapping = boxes => {
  for (const [index, a] of boxes.entries()) {
    for (const b of boxes.slice(index + 1)) {
      if (!(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y)) return [a, b]
    }
  }
  return undefined
}

/** Whether a straight segment from `a` to `b` passes through a box's inside (its border's width in from each edge). */
const crosses = (a, b, box) => {
  const inset = 1
  const [left, right, top, bottom] = [box.x + inset, box.x + box.width - inset, box.y + inset, box.y + box.height - inset]
  const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 4)
  for (let step = 0; step <= steps; step++) {
    const x = a.x + ((b.x - a.x) * step) / Math.max(1, steps),
      y = a.y + ((b.y - a.y) * step) / Math.max(1, steps)
    if (x > left && x < right && y > top && y < bottom) return true
  }
  return false
}

test('a large schema stacks with a lane for each target row, every trunk in the gutter and every key its own arrowhead', () => {
  const schema = read('large-schema')
  // On a 390px phone its lanes would take more than a third of the drawing: it wraps into ranked columns there instead.
  assert.equal(createDatabaseDiff(extractionModel(schema), {available: 390}).layout.mode, 'columns')
  for (const available of [1280, 748, 588]) {
    const {frame, layout} = createDatabaseDiff(extractionModel(schema), {available})
    assert.equal(layout.mode, 'stack', `${available}`)
    // No wider than the frame: it opens across it and scrolls only down.
    assert.ok(layout.width <= available, `${available}: ${layout.width} wide`)
    const left = Math.min(...[...layout.tables.values()].map(box => box.x))
    // Trunks run in the gutter, left of every card: no point of a route is right of the cards' left edge.
    for (const link of frame.links) for (const point of link.points) assert.ok(point.x <= left, `${link.key} at ${point.x}`)
    // Keys to one row share a trunk, and each enters the row at its own port, its own arrowhead.
    const ends = new Map()
    for (const link of frame.links) {
      const target = `${link.principal}\u0000${link.principalColumn ?? ''}`
      ends.set(target, [...(ends.get(target) ?? []), link.points.at(-1).y])
    }
    const shared = [...ends.values()].filter(list => list.length > 1)
    assert.ok(shared.length > 0)
    for (const list of shared) assert.equal(new Set(list).size, list.length)
  }
})

test('a bundled stack keeps every route inside its frame through a comparison, its gutter sized as its stages are placed', async () => {
  const engine = createNativeEngine()
  const later = generated('--tables', '33', '--drop', 'billing_entry')
  for (const [a, b] of [
    [read('large-schema'), later],
    [later, read('large-schema')],
  ]) {
    const model = comparisonModel(a, b, await engine.compare(a, b))
    for (const available of [588]) {
      const transition = createDatabaseTransition(model, scheduleSteps(model), {available})
      assert.ok(transition.layouts.every(layout => layout.mode === 'stack'))
      for (let index = 0; index <= 20; index++) {
        const frame = transition(index / 20)
        for (const link of frame.links) {
          for (const point of link.points) {
            assert.ok(point.x >= 0 && point.x <= frame.width, `${link.key} at ${point.x} of ${frame.width}, ${available} px, ${index / 20}`)
          }
        }
      }
    }
  }
})

test('a hovered key on a shared trunk is drawn again over the keys it shares it with', () => {
  const {frame} = createDatabaseDiff(extractionModel(read('large-schema')), {available: 588})
  const hovered = 'relation:channels_user_id_fkey'
  const raised = raisedLinks(frame.links, {hoveredId: hovered, selectedId: null})
  assert.equal(raised.at(-1).relationship, hovered)
  // The others to its row are not: only the hovered key reads whole along the trunk.
  const target = frame.links.find(link => link.relationship === hovered).principal
  assert.equal(raised.filter(link => link.principal === target).length, 1)
  // A hovered table's keys are raised too, under its own.
  assert.ok(
    raisedLinks(frame.links, {hoveredId: 'table:users', selectedId: null}).every(link =>
      [link.dependent, link.principal].includes('table:users'),
    ),
  )
  assert.deepEqual(raisedLinks(frame.links, {hoveredId: null, selectedId: null}), [])
  // A selected column's links are raised, as its selection paints them, under a hovered link.
  const column = frame.links.find(link => link.relationship === hovered).dependentColumn
  const selected = raisedLinks(frame.links, {hoveredId: 'relation:users_organization_id_fkey', selectedId: column})
  assert.ok(selected.some(link => link.dependentColumn === column))
  assert.equal(selected.at(-1).relationship, 'relation:users_organization_id_fkey')
})

test('a wrapped grid with a self-loop leaves the loop its room: the frame is no wider than the stage at the floor', () => {
  // A hundred and fifty tables in twelve ranks wrap; a large smallest text (a low floor) gives the grid room to wrap
  // into more columns than its ranks, and a frame whose room is a few pixels wider than the widest grid that fits.
  const schema = generated('--tables', '150')
  schema.relationships.push({
    id: 'relation:users_mentor_id_fkey',
    kind: 'relation',
    from: 'table:users',
    to: 'table:users',
    data: {columns: ['organization_id'], principalColumns: ['id'], name: 'users_mentor_id_fkey'},
  })
  const chrome = {...defaultChrome, smallestText: 40}
  const low = openingFloorPx / chrome.smallestText
  const model = extractionModel(schema)
  const unbounded = createDatabaseDiff(model, {available: 1, chrome}).layout
  const columns = new Set([...unbounded.tables.values()].map(box => box.x)).size
  const width = count => count * (unbounded.cardWidth + schemaMetrics.rankGap) - schemaMetrics.rankGap
  // Room for the grid one column short of what the frame's own room gives, and half a self-loop's room to spare.
  const available = Math.ceil((width(columns + 2) + selfLoopRoom / 2) * low)
  const {frame, layout} = createDatabaseDiff(model, {available, chrome})
  assert.equal(layout.mode, 'columns')
  assert.ok(new Set([...layout.tables.values()].map(box => box.x)).size > columns, 'the grid wraps into more columns than its ranks')
  assert.ok(frame.width * low <= available, `${frame.width} × ${low} in ${available}`)
})

test('a wrapped grid is no wider than its room, wrapping up to it, and its ranks side by side where they are wider', () => {
  const {union} = analyse(extractionModel(hundred))
  const sizer = createTextSizer(
    () => [],
    () => [],
  )
  const ranks = Math.max(...union.rank.values()) + 1
  const columns = room => Math.max(...wrapRanks([union], union.rank, schemaMetrics.maxCard, room, sizer).values()) + 1
  const width = count => count * (schemaMetrics.maxCard + schemaMetrics.rankGap) - schemaMetrics.rankGap
  // Unbounded, a desktop stage's proportions take more columns than its ranks.
  const aim = columns(Infinity)
  assert.ok(aim > ranks + 2)
  // Room for two columns more than its ranks: exactly those, and a pixel less, one fewer.
  assert.equal(columns(width(ranks + 2)), ranks + 2)
  assert.equal(columns(width(ranks + 2) - 1), ranks + 1)
  // Too little room for its ranks: they stand side by side, unwrapped, and the view opens at the floor and pans.
  assert.equal(columns(wrappedRoom(588, floor)), ranks)
})

test('a hundred-table schema wraps where its stack would be mostly lines, every link still running between columns', () => {
  for (const available of [588, 390]) {
    const {frame, layout} = createDatabaseDiff(extractionModel(hundred), {available})
    assert.equal(layout.mode, 'columns', `${available}`)
    // Ranks keep their order: a principal is never in a column right of its dependents, unless the link runs back.
    const x = new Map([...layout.tables].map(([id, box]) => [id, box.x]))
    const forward = frame.links.filter(link => x.get(link.principal) < x.get(link.dependent))
    assert.ok(forward.length / frame.links.length > 0.9)
    assert.equal(overlapping([...layout.tables.values()]), undefined)
    // A link crossing a column passes above all of its cards (the crossing band), never between two.
    const boxes = [...layout.tables.values()]
    for (const [key, route] of layout.routes) {
      for (const point of route) {
        const column = boxes.filter(box => box.x === point.x || box.x + box.width === point.x)
        assert.ok(column.length === 0 || point.y < Math.min(...column.map(box => box.y)), `${key} at ${point.x}, ${point.y}`)
      }
    }
  }
})

test('a wrapped schema animates in one frame: every stage wraps, cards keep their columns and never overlap, and the frame never resizes', async () => {
  // Three tables arrive and one leaves with the foreign keys to it, while the schema stays too large to stack.
  const engine = createNativeEngine()
  for (const [a, b] of [
    [hundred, generated('--tables', '103', '--drop', 'billing_entry')],
    [generated('--tables', '103', '--drop', 'billing_entry'), hundred],
  ]) {
    const model = comparisonModel(a, b, await engine.compare(a, b))
    for (const available of [588, 390]) {
      const transition = createDatabaseTransition(model, scheduleSteps(model), {available})
      assert.ok(transition.layouts.length > 1)
      for (const layout of transition.layouts) assert.equal(layout.mode, 'columns')
      // No card changes column between stages: a column a stage leaves empty stays, so nothing slides sideways.
      const column = new Map()
      for (const layout of transition.layouts) {
        for (const [id, box] of layout.tables) {
          assert.equal(column.get(id) ?? box.x, box.x, id)
          column.set(id, box.x)
        }
      }
      const first = transition(0)
      for (let index = 0; index <= 100; index++) {
        const frame = transition(index / 100)
        assert.equal(frame.width, first.width)
        assert.equal(frame.height, first.height)
        const visible = frame.tables.filter(table => table.opacity > 0.01)
        assert.equal(overlapping(visible.map(table => table.box)), undefined, `${available} px at ${index / 100}`)
        // No visible link runs through a visible card other than its own two.
        for (const link of frame.links.filter(item => item.opacity > 0.01)) {
          for (const table of visible) {
            if (table.change.id === link.dependent || table.change.id === link.principal) continue
            const crossing = link.points.slice(1).some((point, at) => crosses(link.points[at], point, table.box))
            assert.equal(crossing, false, `${link.key} through ${table.change.id} at ${index / 100}, ${available} px`)
          }
        }
      }
    }
  }
})
