import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {stepEmphasis} from '@githubnext/projections-renderer-kit'
// `npm test` compiles src/ (without the browser entry) to this cache directory first.
import {diFacts} from '../node_modules/.cache/test/facts.js'
import {buildDiModel} from '../node_modules/.cache/test/model.js'
import {DependencyInjectionRenderer} from '../node_modules/.cache/test/renderer.js'
import {createDiTransition} from '../node_modules/.cache/test/transition.js'
import {compared, extractionModel, scheduleSteps} from './engine.mjs'
import {checkTransitionFrame} from './invariants.mjs'

// The `dotnet-di` extractions of the Shop applications in fixtures/sources (`extract.mjs` regenerates them), as the
// scenarios compare them.
const load = name => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'))
const service = (name, key = 'unkeyed') => `service:Shop:Shop.${name}:${key}`
const noop = () => undefined

const pairs = {
  'captive-introduced': ['shop', 'shop-captive'],
  'captive-fixed': ['shop-captive', 'shop'],
  'several-registrations': ['shop', 'shop-sinks'],
  'keyed-generic': ['shop', 'shop-keyed'],
  cycle: ['shop', 'shop-cycle'],
  'large-shop': ['large', 'large-changed'],
}
const scenario = async name => {
  const [before, after] = pairs[name]
  return (await compared(load(before), load(after))).model
}

test('a service registered three times is one card: it stacks them and shows the last, which the container resolves', () => {
  const sinks = buildDiModel(load('shop-sinks')).units.find(unit => unit.id === service('IEventSink'))
  assert.deepEqual([sinks.registrations, sinks.implementation, sinks.lifetime], [3, 'WebhookEventSink', 'transient'])
})

test('keyed and open generic registrations are cards of their own, a key each and the generic by its name', () => {
  const units = buildDiModel(load('shop-keyed')).units
  const gateways = units.filter(unit => unit.contract === 'IPaymentGateway')
  assert.deepEqual(gateways.map(unit => unit.implementation).toSorted(), ['PayPalPaymentGateway', 'StripePaymentGateway'])
  for (const gateway of gateways) assert.match(gateway.key, gateway.implementation === 'StripePaymentGateway' ? /stripe$/u : /paypal$/u)
  const repository = units.find(unit => unit.id === service('IRepository`1'))
  assert.deepEqual([repository.contract, repository.implementation, repository.lifetime], ['IRepository', 'EfRepository', 'scoped'])
})

test('an application that registers nothing draws no cards and says so', () => {
  assert.equal(buildDiModel(load('empty')).units.length, 0)
  const markup = renderToStaticMarkup(
    createElement(DependencyInjectionRenderer, {
      init: {},
      model: extractionModel(load('empty')),
      comparing: false,
      progress: 1,
      highlighting: 0,
      direction: 1,
      schedule: [],
      rendererName: 'dependency-injection',
      selectedId: null,
      onSelect: noop,
      onOpen: noop,
      reportSteps: noop,
      controls: {},
      declareControls: noop,
      emphasis: stepEmphasis([], 1, 0),
      onAction: () => noop,
      options: {},
      viewport: undefined,
      reducedMotion: false,
      locale: 'en-US',
    }),
  )
  assert.match(markup, /No registrations at this point/u)
  assert.doesNotMatch(markup, /di-card/u)
})

test('the summary states the lifetimes, implementations and registrations each comparison changed', async () => {
  const facts = async name => Object.fromEntries(diFacts(await scenario(name)).map(fact => [fact.id, fact.count]))
  assert.deepEqual(await facts('captive-introduced'), {'implementation-changed': 1, 'lifetime-changed': 2})
  assert.deepEqual(await facts('captive-fixed'), {'implementation-changed': 1, 'lifetime-changed': 2})
  assert.deepEqual(await facts('several-registrations'), {
    'implementation-changed': 1,
    'lifetime-changed': 1,
    'registrations-changed': 1,
  })
  assert.deepEqual(await facts('large-shop'), {'implementation-changed': 1, 'lifetime-changed': 3})
})

test('every scenario of a real extraction draws coherent frames all the way through, both ways', async () => {
  for (const name of Object.keys(pairs)) {
    const model = await scenario(name)
    for (const direction of [1, -1]) {
      const transition = createDiTransition(model, scheduleSteps(model, direction))
      for (let step = 0; step <= 40; step++) {
        const errors = checkTransitionFrame(transition(step / 40), {width: 264, height: transition.height})
        assert.deepEqual(errors, [], `${name} at ${step / 40}, direction ${direction}`)
      }
    }
  }
})

test('the 62-service shop is drawn whole: every card of both revisions, none capped', async () => {
  const transition = createDiTransition(await scenario('large-shop'))
  // Seven modules of eight and six shared services, and the eight of the module that arrives.
  assert.deepEqual([transition.drawn, transition.total, transition.changesLeftOut], [70, 70, 0])
})

test('a dependency cycle is broken where the composition reaches it: what it reaches keeps a row below what resolves it', async () => {
  const {layerDepths} = await import('../node_modules/.cache/test/layout.js')
  const model = buildDiModel(load('shop-cycle'))
  const depth = layerDepths(
    model.units.map(unit => unit.id),
    model.links,
  )
  // OrdersController → OrderService ⇄ InventoryService: the edge back to OrderService is the one counted the other way.
  assert.deepEqual(
    ['OrdersController', 'IOrderService', 'IInventoryService', 'IOrderRepository', 'ShopDbContext'].map(name => depth.get(service(name))),
    [0, 1, 2, 2, 3],
  )
  assert.deepEqual(
    model.units.filter(unit => depth.get(unit.id) === 0).map(unit => unit.id),
    [service('OrdersController')],
    'only the entry point is a root',
  )
  // The walk depends on the graph alone, not on the order the cards and links are listed.
  const reversed = layerDepths(model.units.map(unit => unit.id).toReversed(), model.links.toReversed())
  assert.deepEqual(new Map([...reversed].toSorted()), new Map([...depth].toSorted()))
})
