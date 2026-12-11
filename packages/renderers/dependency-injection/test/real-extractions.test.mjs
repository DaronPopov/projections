import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {rendererSummary, stepEmphasis} from '@githubnext/projections-renderer-kit'
import {summarySentence} from '@githubnext/projections-renderer-sdk/presentation'
// `npm test` compiles src/ (without the browser entry) to this cache directory first.
import {createDiDiff} from '../node_modules/.cache/test/diff-model.js'
import {diFacts} from '../node_modules/.cache/test/facts.js'
import {buildDiModel} from '../node_modules/.cache/test/model.js'
import {DependencyInjectionRenderer} from '../node_modules/.cache/test/renderer.js'
import {dependencyInjectionFacts, dependencyInjectionNouns} from '../node_modules/.cache/test/summary.js'
import {createDiTransition} from '../node_modules/.cache/test/transition.js'
import {compared, extractionModel, scheduleSteps} from './engine.mjs'
import {checkTransitionFrame} from './invariants.mjs'

// The `dotnet-di` extractions of the Shop applications in fixtures/sources (`extract.mjs` regenerates them), as the
// scenarios compare them.
const load = name => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'))
const service = (name, key = 'unkeyed') => `service:Shop:Shop.${name}:${key}`
const noop = () => undefined
const summaryBase = {
  projection: {id: 'p', title: 'P', renderer: 'dependency-injection'},
  theme: {colorMode: 'light', tokens: {}},
  reducedMotion: false,
  locale: 'en',
}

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

test('a service registered three times is one card: it lists them in order, and the last is what a single injection gets', () => {
  const sinks = buildDiModel(load('shop-sinks')).units.find(unit => unit.id === service('IEventSink'))
  assert.deepEqual([sinks.registrations, sinks.implementation, sinks.lifetime], [3, 'WebhookEventSink', 'transient'])
  assert.deepEqual(
    sinks.entries.map(entry => [entry.implementation, entry.lifetime, entry.resolved]),
    [
      ['AuditEventSink', 'singleton', false],
      ['MetricsEventSink', 'singleton', false],
      ['WebhookEventSink', 'transient', true],
    ],
  )
})

test('keyed and open generic registrations are cards of their own, a key each and the generic by its name', () => {
  const units = buildDiModel(load('shop-keyed')).units
  const gateways = units.filter(unit => unit.contract === 'IPaymentGateway')
  assert.deepEqual(gateways.map(unit => unit.implementation).toSorted(), ['PayPalPaymentGateway', 'StripePaymentGateway'])
  // As C# writes the key: the extractor keeps its identity (`System.Private.CoreLib:System.String:paypal`) in the ID.
  for (const gateway of gateways) assert.equal(gateway.key, gateway.implementation === 'StripePaymentGateway' ? '"stripe"' : '"paypal"')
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

test('the summary states the lifetimes and implementations each comparison changed, and counts registrations added', async () => {
  const facts = async name => Object.fromEntries(diFacts(await scenario(name)).map(fact => [fact.id, fact.count]))
  assert.deepEqual(await facts('captive-introduced'), {'implementation-changed': 1, 'lifetime-changed': 2})
  assert.deepEqual(await facts('captive-fixed'), {'implementation-changed': 1, 'lifetime-changed': 2})
  // Appending two registrations to IEventSink adds two rows to its card: no implementation or lifetime changed, and
  // the registrations figure counts them.
  assert.deepEqual(await facts('several-registrations'), {})
  const [before, after] = pairs['several-registrations'].map(load)
  const {model, comparison} = await compared(before, after)
  const init = {...summaryBase, mode: 'comparison', before, after, comparison, comparisonMode: 'diff'}
  const summary = rendererSummary(
    init,
    dependencyInjectionNouns,
    dependencyInjectionFacts({init, model, controls: {}, rendererName: 'dependency-injection'}),
  )
  assert.equal(summarySentence(summary.items, 'en-US'), '8 services · 10 registrations +2 · 10 implementations +2 · 10 dependencies +2')
  assert.deepEqual(await facts('large-shop'), {'implementation-changed': 1, 'lifetime-changed': 3})
})

test('a diff card presents what it folds but draws no part for: a swapped implementation', async () => {
  const card = async (name, id) => createDiDiff(await scenario(name)).units.find(unit => unit.id === service(id))
  const implementation = name => `implementation:Shop:Shop.${name}`
  // A registration is identified by what it binds, so swapping the implementation replaces it too.
  const registration = name => `${service('IEmailSender')}:registration:${implementation(name).replace('implementation:', '')}`
  // .NET gives each implementation an entity: the one the registration named before is drawn by the one it names now.
  assert.deepEqual((await card('captive-introduced', 'IEmailSender')).presents, {
    registration: [registration('SmtpEmailSender')],
    implementation: [implementation('SmtpEmailSender')],
  })
  assert.deepEqual((await card('captive-fixed', 'IEmailSender')).presents, {
    registration: [registration('SendGridEmailSender')],
    implementation: [implementation('SendGridEmailSender')],
  })
  // A listing card draws a row for each registration and its implementation, so it presents nothing besides.
  assert.deepEqual((await card('several-registrations', 'IEventSink')).presents, {registration: [], implementation: []})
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
