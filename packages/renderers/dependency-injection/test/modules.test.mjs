import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {stepEmphasis} from '@githubnext/projections-renderer-kit'
// `npm test` compiles src/ (without the browser entry) to this cache directory first.
import {diMetrics} from '../node_modules/.cache/test/geometry.js'
import {foldId, foldModules, moduleOfType} from '../node_modules/.cache/test/modules.js'
import {frameHeadings, frameRouting, moduleFrames} from '../node_modules/.cache/test/module-frames.js'
import {blockTiers} from '../node_modules/.cache/test/module-tiers.js'
import {routeLinks} from '../node_modules/.cache/test/card.js'
import {createDiDiff, diffCardBoxes} from '../node_modules/.cache/test/diff-model.js'
import {diComposition, diUnion} from '../node_modules/.cache/test/union.js'
import {DependencyInjectionRenderer} from '../node_modules/.cache/test/renderer.js'
import {compared, extractionModel} from './engine.mjs'
import {largePair} from './large.mjs'

const noop = () => undefined

test("a type names its module by its extractor's convention: a .NET assembly, a JVM package, or none", () => {
  assert.equal(moduleOfType('Orders.Api:Orders.Api.Services.OrderService'), 'Orders.Api')
  assert.equal(moduleOfType('Orders.Api:System.Collections.Generic.List`1[Orders.Domain:Orders.Domain.Order]'), 'Orders.Api')
  assert.equal(moduleOfType('com.example.orders.OrderService'), 'com.example.orders')
  // A nested class is in its outermost class's package.
  assert.equal(moduleOfType('java.time.Clock.SystemClock'), 'java.time')
  assert.equal(moduleOfType('com.example.Outer$Inner'), 'com.example')
  assert.equal(moduleOfType('OrderService'), undefined)
  assert.equal(moduleOfType('List<com.example.Order>'), undefined)
  assert.equal(moduleOfType(undefined), undefined)
})

test('above the threshold, each module draws its units near the changes and folds the rest; one with none folds whole', () => {
  // `a1` changed and injects `a2`; `a3` is unrelated; module `b` has no unit near a change; `loose` is in no module.
  const ids = ['a1', 'a2', 'a3', 'b1', 'b2', 'loose']
  const moduleOf = id => (id === 'loose' ? undefined : id[0])
  const links = [{from: 'a1', to: 'a2'}]
  const changed = new Set(['a1'])
  assert.equal(foldModules(ids, moduleOf, changed, links, new Set(), 6).folds.size, 0, 'at the threshold nothing folds')
  const folded = foldModules(ids, moduleOf, changed, links, new Set(), 5)
  assert.deepEqual(folded.folds.get(foldId('a')), {id: foldId('a'), module: 'a', members: ['a3'], partial: true, registrations: 1})
  assert.deepEqual(folded.folds.get(foldId('b')), {id: foldId('b'), module: 'b', members: ['b1', 'b2'], partial: false, registrations: 2})
  // An open module's frame holds its units near the changes and its fold's card; a whole fold is in no frame.
  assert.deepEqual([...folded.groups], [['a', ['a1', 'a2', foldId('a')]]])
  assert.ok(!folded.foldOf.has('loose') && ![...folded.groups.values()].flat().includes('loose'))
  // Opened by the person, a module is drawn whole.
  const opened = foldModules(ids, moduleOf, changed, links, new Set([foldId('b')]), 5)
  assert.deepEqual(opened.groups.get('b'), ['b1', 'b2'])
  // Grouped, it would still draw more cards than the limit: drawn as before.
  assert.equal(foldModules(ids, moduleOf, changed, links, new Set(), 5, 3).groups.size, 0)
  // Within the limit as it first opens, it stays grouped once the person opens a module past it.
  const past = foldModules(ids, moduleOf, changed, links, new Set([foldId('a'), foldId('b')]), 5, 5)
  assert.deepEqual([...past.groups.keys()], ['a', 'b'])
})

test('a comparison that groups nothing keeps every link, and an extraction alone never folds', async () => {
  const {before, after} = largePair({modules: 4, perModule: 25, changes: 3, hubs: 1})
  const {model} = await compared(before, after)
  const small = diUnion(model)
  assert.equal(small.folds.size, 0)
  assert.deepEqual(
    small.links.map(({key}) => key),
    diComposition(model).links.map(({key}) => key),
  )
  const large = largePair({modules: 8, perModule: 25, changes: 3, hubs: 0}).after
  const alone = diUnion(extractionModel(large))
  assert.ok(alone.total > 150)
  assert.equal(alone.folds.size + alone.groups.size, 0)
})

/** A NestJS-shaped container of 8 modules of 25 providers, 3 of them changed: most of its modules untouched. */
async function container() {
  const {before, after} = largePair({modules: 8, perModule: 25, changes: 3, hubs: 0})
  return (await compared(before, after)).model
}

test("a large container draws its unchanged modules as one card each, its changed modules' units in frames that never overlap", async () => {
  const model = await container()
  const union = diUnion(model)
  assert.ok(union.total > 150, `${union.total} units`)
  assert.ok(union.folds.size >= 4, `${union.folds.size} folds`)
  assert.ok(union.groups.size >= 1)
  // Every changed unit is drawn, in its module's frame; no folded unit is drawn, and the drawing is small.
  const grouped = new Set([...union.groups.values()].flat())
  for (const [id, {status}] of union.statuses) if (status !== 'unchanged') assert.ok(grouped.has(id), `changed ${id} is framed`)
  for (const fold of union.folds.values()) for (const member of fold.members) assert.ok(!union.ids.includes(member))
  assert.ok(union.ids.length <= 150, `${union.ids.length} cards`)
  assert.equal(union.represented, union.total)
  // Between two folds nothing is drawn.
  for (const {link} of union.links) assert.ok(!(union.folds.has(link.from) && union.folds.has(link.to)), link.id)
  // Every arrow joins two cards drawn, and none runs inside a fold.
  for (const {link} of union.links) {
    assert.ok(union.positions.has(link.from) && union.positions.has(link.to), link.id)
    assert.notEqual(link.from, link.to)
  }
  const boxes = new Map(
    [...union.positions].map(([id, {x, y}]) => [
      id,
      {x: x - diMetrics.width / 2, y: y - diMetrics.height / 2, width: diMetrics.width, height: diMetrics.height},
    ]),
  )
  const frames = moduleFrames(union.groups, boxes)
  const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
  for (const [index, frame] of frames.entries()) {
    for (const other of frames.slice(index + 1)) assert.ok(!overlap(frame, other), `${frame.module} and ${other.module}`)
    const members = new Set(union.groups.get(frame.module))
    for (const [id, box] of boxes) if (!members.has(id)) assert.ok(!overlap(frame, box), `${id} is outside ${frame.module}`)
  }
})

test('a fold counts the registrations its units hold, and an opened module the cap leaves out is drawn folded again', async () => {
  const model = await container()
  const union = diUnion(model)
  for (const fold of union.folds.values()) {
    const held = fold.members.reduce((sum, id) => sum + Math.max(1, (union.after.get(id) ?? union.before.get(id)).registrations), 0)
    assert.equal(fold.registrations, held, fold.id)
  }
  // Every module opened, with room for only the changed units and the opened modules' first: one is left out whole.
  const every = new Set(union.folds.keys())
  const capped = diUnion(model, undefined, 12, every)
  const left = [...capped.folds.values()].filter(fold => every.has(fold.id))
  assert.ok(left.length > 0, 'some opened module is drawn folded again')
  for (const fold of left) {
    assert.ok(capped.ids.includes(fold.id))
    // Framed round its one card, as a module folded whole is.
    assert.deepEqual(capped.groups.get(fold.module), [fold.id], fold.module)
  }
  // Within the cap, its own cards and those of the modules drawn folded again.
  assert.ok(capped.ids.length <= 12, `${capped.ids.length} cards`)
})

test('an opened module is drawn open, in a frame, in place of its card', async () => {
  const model = await container()
  const fold = [...diUnion(model).folds.values()].find(candidate => !candidate.partial)
  const opened = diUnion(model, undefined, undefined, new Set([fold.id]))
  assert.ok(!opened.folds.has(fold.id) && !opened.ids.includes(fold.id))
  assert.deepEqual(opened.groups.get(fold.module), fold.members)
})

test('diff mode draws a frame for each open module and a card for each folded one, saying what it holds', async () => {
  const model = await container()
  const union = diUnion(model)
  const highlighting = 1
  const html = renderToStaticMarkup(
    createElement(DependencyInjectionRenderer, {
      model,
      comparing: true,
      diff: true,
      comparisonMode: 'diff',
      pane: undefined,
      progress: 1,
      highlighting,
      direction: 1,
      schedule: [],
      selectedId: null,
      onSelect: noop,
      onOpen: noop,
      reportSteps: noop,
      reportLegend: noop,
      controls: {},
      declareControls: noop,
      emphasis: stepEmphasis([], 1, highlighting),
      onAction: () => noop,
      options: {},
      viewport: undefined,
      reducedMotion: false,
      locale: 'en-US',
    }),
  )
  assert.equal(html.match(/class="di-module-frame"/gu)?.length, union.groups.size)
  assert.equal(html.match(/class="di-card di-fold pk-compact"/gu)?.length, union.folds.size)
  const fold = [...union.folds.values()].find(candidate => !candidate.partial)
  assert.match(html, new RegExp(`aria-label="Show the ${fold.registrations} unchanged registrations of module ${fold.module}"`, 'u'))
  // The host finds a folded item on its fold's card.
  const [member] = fold.members
  assert.match(html, new RegExp(`data-entity-id="${fold.id}" data-entity-aliases="[^"]*${member}`, 'u'))
  assert.doesNotMatch(html, /Showing \d/u, 'nothing is capped')
})

test('blocks are tiered so every arrow between them points down, and only a cycle breaks that, by index', () => {
  // 0 → 1 → 3, 0 → 2 → 3, and 4 alone.
  assert.deepEqual(
    blockTiers(5, [
      [0, 1],
      [1, 3],
      [0, 2],
      [2, 3],
    ]),
    [0, 1, 1, 2, 0],
  )
  // A long arrow keeps its target below the chain: 0 → 1 → 2 and 0 → 2.
  assert.deepEqual(
    blockTiers(3, [
      [0, 2],
      [0, 1],
      [1, 2],
    ]),
    [0, 1, 2],
  )
  // 1 and 2 construct each other's units: ordered by index, the arrow from 2 back to 1 is the only one up; 0 → 1, 2 → 3.
  assert.deepEqual(
    blockTiers(4, [
      [0, 1],
      [1, 2],
      [2, 1],
      [2, 3],
    ]),
    [0, 1, 2, 3],
  )
  // Blocks listed after the ones they construct still go below them.
  assert.deepEqual(
    blockTiers(3, [
      [2, 1],
      [1, 0],
    ]),
    [2, 1, 0],
  )
})

/** Points along an SVG path of `M`, `L` and `C` commands, as the router draws them, every `step` of each segment. */
function pathPoints(d, step = 0.05) {
  const numbers = command =>
    command
      .slice(1)
      .trim()
      .split(/[\s,]+/u)
      .map(Number)
  const points = []
  let at
  for (const command of d.match(/[MLC][^MLC]*/gu)) {
    const values = numbers(command)
    if (command[0] === 'M') at = {x: values[0], y: values[1]}
    else if (command[0] === 'L') {
      const to = {x: values[0], y: values[1]}
      for (let t = 0; t <= 1; t += step) points.push({x: at.x + (to.x - at.x) * t, y: at.y + (to.y - at.y) * t})
      at = to
    } else {
      const [c0, c1, c2, to] = [at, ...[0, 2, 4].map(index => ({x: values[index], y: values[index + 1]}))]
      const mix = (key, t) => (1 - t) ** 3 * c0[key] + 3 * (1 - t) ** 2 * t * c1[key] + 3 * (1 - t) * t ** 2 * c2[key] + t ** 3 * to[key]
      for (let t = 0; t <= 1; t += step) points.push({x: mix('x', t), y: mix('y', t)})
      at = to
    }
  }
  return points
}

test('every arrow of a container grouped by module points down, and none crosses a frame of a module it neither leaves nor reaches, or a label', async () => {
  const diff = createDiDiff(await container())
  assert.ok(diff.groups.size >= 2, `${diff.groups.size} frames`)
  // The boxes diff mode draws and routes (`DiffView`).
  const boxes = diffCardBoxes(diff)
  const frames = moduleFrames(diff.groups, boxes)
  const routes = routeLinks(boxes, diff.links, 0.5, ...frameRouting(frames, diff.groups, boxes))
  const across = diff.links.filter(link => [...diff.groups.values()].every(ids => !(ids.includes(link.fromId) && ids.includes(link.toId))))
  assert.ok(across.length >= 5, `${across.length} arrows between modules`)
  for (const link of diff.links) {
    const [from, to] = [boxes.get(link.fromId), boxes.get(link.toId)]
    assert.ok(to.y >= from.y + from.height, `${link.fromId} → ${link.toId} points up`)
    const route = routes.get(link.key)
    assert.equal(route.crossing, undefined, `${link.fromId} → ${link.toId} crosses ${route.crossing}`)
    const points = pathPoints(route.d)
    // Nor over a frame's label, its own included.
    for (const {box} of frameHeadings(frames, diff.groups, boxes).labels) {
      const over = points.find(({x, y}) => x > box.x && x < box.x + box.width && y > box.y && y < box.y + box.height)
      assert.equal(over, undefined, `${link.fromId} → ${link.toId} crosses a frame's label`)
    }
    for (const frame of frames) {
      const members = diff.groups.get(frame.module)
      if (members.includes(link.fromId) || members.includes(link.toId)) continue
      const inside = points.find(({x, y}) => x > frame.x && x < frame.x + frame.width && y > frame.y && y < frame.y + frame.height)
      assert.equal(inside, undefined, `${link.fromId} → ${link.toId} crosses the frame of ${frame.module}`)
    }
  }
})
