// The shared renderer catalog loader (`catalog.ts`): one request in flight, a failure forgotten, a success kept.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {catalogFailureNotice, catalogRenderers, rendererCatalog, withCatalogFailure} from '../dist/index.js'

const graph = {name: 'graph', title: 'Graph', handles: ['graph'], url: 'https://renderers.test/graph/index.html', source: 'builtin'}

test('a failed load is reported and forgotten, so the next one asks again and keeps what loads', async () => {
  let requests = 0
  const answers = [() => Promise.reject(new Error('404 for index.json')), () => Promise.resolve([graph])]
  const catalog = rendererCatalog(() => {
    requests++
    return answers[requests - 1]()
  })
  const heard = []
  const unsubscribe = catalog.subscribe(renderers => heard.push(renderers))
  // Callers share the request in flight.
  const [first, second] = await Promise.all([catalog.load(), catalog.load()])
  assert.equal(requests, 1)
  assert.equal(first, second)
  assert.equal(first.failure, '404 for index.json')
  assert.deepEqual(catalogRenderers(first), [])
  assert.equal(catalog.loaded, undefined)
  // The failure isn't kept: retrying asks again.
  const retried = await first.retry()
  assert.equal(requests, 2)
  assert.deepEqual(retried, {renderers: [graph]})
  assert.deepEqual(catalog.loaded, [graph])
  // Subscribers hear of the load that succeeded, whoever asked for it, and only once.
  assert.deepEqual(heard, [[graph]])
  unsubscribe()
  // A catalog that loaded is kept.
  assert.deepEqual(await catalog.load(), {renderers: [graph]})
  assert.equal(requests, 2)
})

test('the failure notice says the renderers couldn’t load, not that none presents the projection', () => {
  assert.equal(catalogFailureNotice('Failed to fetch.'), "The renderers couldn't load (Failed to fetch). Showing the built-in table view.")
})

test("a built-in renderer's projection says the renderers couldn't load; a resolved one is kept", () => {
  const notice = "The renderers couldn't load (offline). Showing the built-in table view."
  assert.deepEqual(withCatalogFailure({notice: 'The renderer "graph" is not available here.'}, 'graph', 'offline'), {notice})
  assert.deepEqual(withCatalogFailure({renderer: graph}, 'graph', 'offline'), {renderer: graph})
  // A custom bundle's own reason stands: the catalog isn't why it's missing.
  const custom = {notice: 'The custom renderer r/dist is not available here.'}
  assert.equal(withCatalogFailure(custom, {bundle: 'r/dist'}, 'offline'), custom)
  assert.deepEqual(withCatalogFailure({notice: 'none'}, 'graph', undefined), {notice: 'none'})
})

test('a request that throws before it returns a promise fails like one that rejects', async () => {
  const catalog = rendererCatalog(() => {
    throw new Error('no base URL')
  })
  const result = await catalog.load()
  assert.equal(result.failure, 'no base URL')
  assert.equal(typeof result.retry, 'function')
})

test('the notice drops trailing dots and spaces from the reason', () => {
  assert.equal(catalogFailureNotice('Offline. . \t'), "The renderers couldn't load (Offline). Showing the built-in table view.")
})
