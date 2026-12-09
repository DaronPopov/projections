import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createNativeEngine} from '@githubnext/projections-engine/native'
import {changesScope, comparisonModel, scopedModel, unconnectedCards} from '@githubnext/projections-renderer-kit'
import {subsetContext} from '../../kit/dist/scope-context.js'
import {dependencyContext} from '../node_modules/.cache/test/dependencies/scope.js'

const engine = createNativeEngine()
const read = value => (typeof value === 'string' ? JSON.parse(readFileSync(new URL(`../${value}`, import.meta.url), 'utf8')) : value)
const scenarios = JSON.parse(readFileSync(new URL('../scenarios.json', import.meta.url), 'utf8')).scenarios.filter(
  item => item.before && item.after,
)

/** A scenario's Changes scope as the graph renderer lays it out: its context (`main.tsx`), with neighbour groups. */
async function laidOut(scenario) {
  const [before, after] = [read(scenario.before), read(scenario.after)]
  const all = comparisonModel(before, after, await engine.compare(before, after))
  const scope = changesScope(all, {query: '', changesOnly: true, ids: null})
  const named = scenario.renderer === 'dependencies' ? dependencyContext : undefined
  const {ids, groups} = subsetContext(all, scope, named, scenario.renderer ?? 'graph', 'omit', true)
  const shown = new Set([...scope.shown, ...ids])
  return {all, scope, ids, groups, model: scopedModel(all, shown, 'omit', new Set(), groups).model}
}

test('every graph scenario’s Changes scope keeps the connection rule: a card it draws keeps a line when All draws one', async () => {
  for (const scenario of scenarios) {
    const {all, model, groups} = await laidOut(scenario)
    const drawn = new Set([...model.entities, ...model.relationships].map(row => row.id))
    // A group card's link connects its anchor (its members, which it stands for, aren't drawn); every other line is All's.
    const anchors = new Set(groups.values().map(group => group.anchor))
    const unconnected = unconnectedCards(all, drawn).filter(id => !anchors.has(id))
    assert.deepEqual(unconnected, [], scenario.id)
  }
})

test('the Changes scope brings neighbours only to connect a card: a connected change brings none, and a group stands for the rest', async () => {
  const byId = id => scenarios.find(item => item.id === id)
  // The Rails update's cards are all connected by their changes and paths: nothing is added beyond the renderer's own.
  const rails = await laidOut(byId('bundler-rails-update'))
  const named = new Set(dependencyContext(rails.all, rails.scope.changes))
  assert.deepEqual(
    rails.ids.filter(id => !named.has(id) && !rails.scope.shown.has(id)),
    [],
  )
  assert.equal(rails.groups.size, 0)
  // Three endpoints change style and no link changes: each keeps its repository and specification, shared ones drawn once.
  const access = await laidOut(byId('endpoint-access'))
  assert.deepEqual(access.ids.toSorted(), [
    'aggregate:Catalog',
    'endpoint:get-item--applies->spec:ItemById',
    'endpoint:get-item--repository->aggregate:Catalog',
    'endpoint:list-items--applies->spec:ItemsPage',
    'endpoint:list-items--repository->aggregate:Catalog',
    'endpoint:update-item--applies->spec:ItemById',
    'endpoint:update-item--repository->aggregate:Catalog',
    'spec:ItemById',
    'spec:ItemsPage',
  ])
})
