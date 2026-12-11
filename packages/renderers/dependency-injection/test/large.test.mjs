import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {changesScope, placingContext, scopedModel, stepEmphasis} from '@githubnext/projections-renderer-kit'
// Not exported: how much work checking routes against the cards in their way has done, for budgets like the one below.
import {obstacleWork} from '../../kit/dist/edge-arrows/obstacle-work.js'
import {routeLinks} from '../node_modules/.cache/test/card.js'
import {diMetrics} from '../node_modules/.cache/test/geometry.js'
// `npm test` compiles src/ (without the browser entry) to this cache directory first.
import {diCap} from '../node_modules/.cache/test/cap.js'
import {diUnitLimit} from '../node_modules/.cache/test/constants.js'
import {createDiDiff} from '../node_modules/.cache/test/diff-model.js'
import {createDiTransition} from '../node_modules/.cache/test/transition.js'
import {diComposition, diUnion} from '../node_modules/.cache/test/union.js'
import {diFacts} from '../node_modules/.cache/test/facts.js'
import {DependencyInjectionRenderer} from '../node_modules/.cache/test/renderer.js'
import {compared} from './engine.mjs'
import {largePair} from './large.mjs'

const noop = () => undefined

test('the cap draws every unit up to its limit, in the order given', () => {
  const ids = ['a', 'b', 'c']
  assert.deepEqual(diCap(ids, new Set(['c']), [], 3), {ids, total: 3, changesLeftOut: 0})
})

test('past its limit, the cap keeps the changes, then the units they link to, then the most connected, by ID', () => {
  // `h` is the hub; `c` changed and links to `l`; the rest are unchanged leaves.
  const ids = ['a', 'b', 'c', 'h', 'l', 'z']
  const links = [
    {from: 'a', to: 'h'},
    {from: 'b', to: 'h'},
    {from: 'z', to: 'h'},
    {from: 'c', to: 'l'},
  ]
  const changed = new Set(['c'])
  assert.deepEqual(diCap(ids, changed, links, 1).ids, ['c'])
  assert.deepEqual(diCap(ids, changed, links, 2).ids, ['c', 'l'])
  assert.deepEqual(diCap(ids, changed, links, 3).ids, ['c', 'h', 'l'], 'kept in the order given')
  // Ties among the unchanged rest go by ID.
  assert.deepEqual(diCap(ids, changed, links, 4).ids, ['a', 'c', 'h', 'l'])
  assert.equal(diCap(ids, changed, links, 4).total, 6)
})

test('the cap keeps the units of a module the person opened after the changes, and counts only changes left out', () => {
  // `z` changed; `a1` to `a3` are an opened module's, linked to nothing.
  const ids = ['a1', 'a2', 'a3', 'z']
  const cap = diCap(ids, new Set(['z']), [], 2, new Set(['a1', 'a2', 'a3']))
  assert.deepEqual(cap.ids, ['a1', 'z'])
  assert.equal(cap.changesLeftOut, 0)
})

test('the cap leaves out changes only when they alone are more than its limit, and counts them', () => {
  const ids = ['a', 'b', 'c', 'd']
  const cap = diCap(ids, new Set(ids), [{from: 'd', to: 'a'}], 2)
  assert.deepEqual(cap.ids, ['a', 'd'], 'the most connected changes first')
  assert.equal(cap.changesLeftOut, 2)
})

test('the large synthetic container pair is the size it says: about 4,500 entities and 200 changed registrations', async () => {
  const {before, after} = largePair()
  assert.ok(before.entities.length > 4400 && after.entities.length > 4400, `${before.entities.length} entities`)
  const {model} = await compared(before, after)
  const changed = [...diUnion(model).statuses.values()].filter(({status}) => status !== 'unchanged').length
  assert.ok(changed >= 150 && changed <= 300, `${changed} changed registrations`)
})

test('a container of thousands of registrations lays out, routes and draws only the units the cap keeps, every change among them', async () => {
  const {before, after} = largePair()
  const {model} = await compared(before, after)
  const union = diUnion(model)
  assert.ok(union.total > 3 * diUnitLimit, `${union.total} units`)
  // The layout places only what is drawn: the units it is given are the units drawn, and no more than the limit.
  assert.equal(union.positions.size, union.ids.length)
  assert.equal(union.ids.length, diUnitLimit)
  assert.equal(union.changesLeftOut, 0)
  for (const [id, {status}] of union.statuses) if (status !== 'unchanged') assert.ok(union.positions.has(id), `changed ${id} is drawn`)
  for (const {link} of union.links) assert.ok(union.positions.has(link.from) && union.positions.has(link.to), link.id)

  const transition = createDiTransition(model)
  assert.equal(new Set(transition.endpoints.units.map(unit => unit.id)).size, diUnitLimit)
  assert.equal(transition.total, union.total)
  const diff = createDiDiff(model)
  assert.equal(diff.units.length, diUnitLimit)
  // A card lists every dependency it gained or lost, even one to a card the cap leaves out.
  for (const unit of diff.units.filter(card => card.before && card.after)) {
    assert.equal(unit.dependencies.length, union.oneSided.filter(({link}) => link.from === unit.id).length, unit.id)
  }
  assert.ok(
    union.oneSided.some(({link}) => !union.positions.has(link.to)),
    'some gained or lost dependency points off the drawing',
  )

  // Drawn whole in diff mode, as `compare --png` does: the cards drawn are the cap's, and the notice says so. The
  // budget is generous (the same render without the cap took minutes); the counts above are what keep it so.
  const started = performance.now()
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
  const elapsed = performance.now() - started
  assert.equal(html.match(/data-unit-id="/gu)?.length, diUnitLimit)
  // A folded module's card stands for each of its units: the notice counts them (`DiUnion.represented`).
  assert.match(
    html,
    new RegExp(
      `Showing ${union.represented.toLocaleString('en-US')} of ${union.total.toLocaleString('en-US')} registrations, changes first`,
      'u',
    ),
  )
  assert.ok(elapsed < 60_000, `drawn in ${Math.round(elapsed)} ms`)
})

test('a dependency whose only change is its kind (optional, collection) is drawn, with both its cards, before unchanged ones', async () => {
  const {before, after} = largePair({changes: 0})
  const degree = new Map()
  const dependencies = after.relationships.filter(row => row.kind === 'dependsOn')
  const serviceOf = id => id.replace(/^implementation:/u, 'service:')
  for (const row of dependencies) {
    for (const end of [serviceOf(row.from), row.to]) degree.set(end, (degree.get(end) ?? 0) + 1)
  }
  // The least connected dependency: more connected unchanged cards would fill the cap without the rule.
  const quiet = dependencies.toSorted(
    (a, b) => degree.get(serviceOf(a.from)) + degree.get(a.to) - (degree.get(serviceOf(b.from)) + degree.get(b.to)),
  )[0]
  const changed = structuredClone(after)
  changed.relationships.find(row => row.id === quiet.id).data.optional = true
  const {model} = await compared(before, changed)
  const union = diUnion(model)
  assert.ok(diComposition(model).ids.length > diUnitLimit)
  assert.ok(
    [...union.statuses.values()].every(({status}) => status === 'unchanged'),
    'no card changed',
  )
  const arrow = union.links.find(({link}) => link.id === quiet.id)
  assert.ok(arrow, 'the changed arrow is drawn')
  assert.equal(arrow.status, 'modified')
  assert.ok(union.positions.has(arrow.link.from) && union.positions.has(arrow.link.to))
  assert.equal(union.changesLeftOut, 0)
})

test("the summary's facts count every unit, not only the ones the cap draws", async () => {
  // More lifetimes change than the cap draws: the facts still count each one.
  const {before, after} = largePair({modules: 10, perModule: 50, changes: 0, hubs: 0})
  const changed = structuredClone(after)
  for (const entity of changed.entities) if (entity.kind === 'registration') entity.data.lifetime = 'scoped'
  const {model} = await compared(before, changed)
  assert.ok(diUnion(model).ids.length < diComposition(model).ids.length)
  const lifetimes = diFacts(model).find(fact => fact.id === 'lifetime-changed')
  assert.equal(lifetimes?.count, diComposition(model).ids.length)
})

test("in the Changes scope, a large container's arrows are checked against the cards near them, not every card", async () => {
  const {before, after} = largePair()
  const {model} = await compared(before, after)
  // What the shell lays out under the Changes scope (`MountOptions.scope` `subset`, parts whole).
  const scope = changesScope(model, {changesOnly: true, ids: null})
  const shown = new Set([...scope.shown, ...placingContext(model, scope.changes, scope.shown)])
  const diff = createDiDiff(scopedModel(model, shown, 'whole').model)
  const boxes = new Map(
    diff.units.map(unit => [
      unit.id,
      {x: unit.x - diMetrics.width / 2, y: unit.y - diMetrics.height / 2, width: diMetrics.width, height: unit.height},
    ]),
  )
  // A shared provider hundreds of classes inject: its arrows pass most of the cards.
  const fanIn = Math.max(
    ...Map.groupBy(diff.links, link => link.toId)
      .values()
      .map(links => links.length),
  )
  assert.ok(fanIn > 100, `${fanIn} arrows into one card`)
  const start = {...obstacleWork}
  const routes = routeLinks(boxes, diff.links)
  assert.equal(routes.size, diff.links.length)
  const points = obstacleWork.points - start.points
  // Each route is sampled once and each card tests only the samples level with it (`anyInside`): about 75 million point
  // tests here. Testing every sample against every card is about 7.3 billion (and the router once sampled each route
  // again for every card too), which took minutes in a browser.
  assert.ok(points < 150_000_000, `${points.toLocaleString('en-US')} point tests`)
})
