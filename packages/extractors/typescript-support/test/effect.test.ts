import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {test} from 'node:test'
import type {Extraction} from '../src/types.ts'
import {collectTypeScript} from './support.ts'

const byText = (a: unknown, b: unknown): number => JSON.stringify(a).localeCompare(JSON.stringify(b))

const checkout = fileURLToPath(new URL('../../../../', import.meta.url))

function extract(fixture: string, files: string[]) {
  const root = fileURLToPath(new URL(`./fixtures/${fixture}/`, import.meta.url))
  const definition = {
    id: 'services',
    extractor: 'effect-di',
    renderer: 'dependency-injection',
    inputs: {tsconfig: 'tsconfig.json'},
  }
  return collectTypeScript({
    extractor: 'effect-di',
    files: [...files, 'tsconfig.json'],
    checkout,
    input: {
      protocolVersion: 0,
      projection: {id: definition.id, definition},
      repository: {
        root,
        mode: 'materialized',
        revision: {
          kind: 'commit',
          commit: 'fixture',
          ref: 'HEAD',
          dirty: false,
        },
      },
      capabilities: {trusted: false, network: false},
    },
  })
}

/** Each registration as `site: service <- implementation (lifetime[, resource scope])`, and each dependency likewise. */
function wiring(extraction: Extraction) {
  const entity = (id: string) => extraction.entities.find(item => item.id === id)
  const edges = (kind: string) => extraction.relationships.filter(edge => edge.kind === kind)
  const text = (value: unknown): string => (typeof value === 'string' ? value : JSON.stringify(value))
  const token = (id: string) => text(entity(id)?.data?.token)
  const implemented = new Map(edges('implements').map(edge => [edge.from, edge.to]))
  const sites = new Map(edges('implements').map(edge => [edge.to, entity(edge.from)?.label]))
  const registrations = edges('registration').map(edge => {
    const registration = entity(edge.to)
    const implementation = entity(implemented.get(edge.to) ?? '')
    const {lifetime, resourceScope} = registration?.data ?? {}
    const resource = resourceScope === undefined ? '' : `, ${text(resourceScope)}`
    return `${registration?.label}: ${token(edge.from)} <- ${implementation?.label} (${text(lifetime)}${resource})`
  })
  const dependencies = edges('dependsOn').map(edge => `${sites.get(edge.from)}: ${entity(edge.from)?.label} -> ${token(edge.to)}`)
  return {
    registrations: registrations.toSorted(byText),
    dependencies: dependencies.toSorted(byText),
  }
}

test('Effect services are keyed by their tag, and each provision registers what it builds there', async () => {
  const extraction = await extract('effect', ['orders.ts'])
  assert.deepEqual(extraction.vocabularies, ['dependency-injection/v0'])
  assert.equal(extraction.warnings, undefined)
  const services = extraction.entities.filter(item => item.kind === 'service').map(item => [item.id, item.label, item.data?.token])
  assert.deepEqual(services.toSorted(byText), [
    // A standalone tag no Layer provides is a service all the same.
    ['service:orders%2FClock', 'Clock', 'orders/Clock'],
    ['service:orders%2FDatabase', 'Database', 'orders/Database'],
    // A `Context.GenericTag` keys the interface it stands for.
    ['service:orders%2FMailer', 'Mailer', 'orders/Mailer'],
    ['service:orders%2FOrders', 'Orders', 'orders/Orders'],
    ['service:orders%2FReports', 'Reports', 'orders/Reports'],
  ])
  const {registrations, dependencies} = wiring(extraction)
  assert.deepEqual(registrations, [
    // A class property's Layer is read through, and `Effect.Service`'s `Default` is named for its class.
    'app: orders/Database <- DatabaseLive (singleton, Layer.scoped)',
    'app: orders/Mailer <- MailerLive (singleton)',
    'app: orders/Orders <- Orders.Default (singleton)',
    // A fresh Layer is built apart from the same Layer beside it.
    'combined #2: orders/Database <- DatabaseLive (singleton, Layer.scoped)',
    'combined: orders/Database <- DatabaseLive (transient, Layer.scoped)',
    // Within one fresh memo map, the Layer both branches reach is built once.
    'freshComposite: orders/Database <- DatabaseLive (transient, Layer.scoped)',
    'freshComposite: orders/Orders <- Orders.Default (transient)',
    'isolated: orders/Database <- DatabaseLive (transient, Layer.scoped)',
    // The same Layer, per request and at startup: a finalizer makes neither scoped.
    'listen: orders/Database <- DatabaseLive (scoped, Layer.scoped)',
    'listen: orders/Orders <- Orders.Default (scoped)',
    'main: orders/Database <- DatabaseLive (singleton, Layer.scoped)',
    // A service's `dependencies` are built with its Default.
    'reports: orders/Database <- DatabaseLive (singleton, Layer.scoped)',
    'reports: orders/Orders <- Orders.Default (singleton)',
    'reports: orders/Reports <- Reports.Default (singleton)',
    'serve: orders/Database <- DatabaseLive (singleton, Layer.scoped)',
    'serve: orders/Orders <- Orders.Default (singleton)',
    // `Orders.Default`, reached twice, is one Layer.
    'twice: orders/Database <- DatabaseLive (singleton, Layer.scoped)',
    'twice: orders/Orders <- Orders.Default (singleton)',
  ])
  assert.deepEqual(dependencies, [
    'app: Orders.Default -> orders/Database',
    'freshComposite: Orders.Default -> orders/Database',
    'listen: Orders.Default -> orders/Database',
    'reports: Orders.Default -> orders/Database',
    'reports: Reports.Default -> orders/Orders',
    'serve: Orders.Default -> orders/Database',
    'twice: Orders.Default -> orders/Database',
  ])
  assert.ok(extraction.relationships.every(edge => edge.confidence === 'derived'))
})

test('Effect IDs encode each part once', async () => {
  const extraction = await extract('effect', ['orders.ts'])
  const ids = [...extraction.entities, ...extraction.relationships].map(item => item.id)
  assert.deepEqual(
    ids.filter(id => id.includes('%25')),
    [],
  )
  assert.ok(ids.includes('service:orders%2FDatabase:registration:orders.ts:serve:1:1'))
  assert.ok(ids.includes('service:orders%2FDatabase:registration:orders.ts:serve:1:1:implements'))
})

test('Swapping the Layer a site provides keeps its registrations and changes their implementation', async () => {
  const before = await extract('effect-swap/before', ['app.ts'])
  const after = await extract('effect-swap/after', ['app.ts'])
  const registrations = (extraction: Extraction) =>
    extraction.entities.filter(item => item.kind === 'registration').map(item => [item.id, item.data?.implementation])
  // Two provision sites stay two registrations.
  assert.deepEqual(registrations(before).toSorted(byText), [
    ['service:orders%2FDatabase:registration:app.ts:refresh:1:1', 'DatabaseLive'],
    ['service:orders%2FDatabase:registration:app.ts:serve:1:1', 'DatabaseLive'],
  ])
  assert.deepEqual(registrations(after).toSorted(byText), [
    ['service:orders%2FDatabase:registration:app.ts:refresh:1:1', 'DatabaseTest'],
    ['service:orders%2FDatabase:registration:app.ts:serve:1:1', 'DatabaseTest'],
  ])
  assert.deepEqual(wiring(after).registrations, [
    'refresh: orders/Database <- DatabaseTest (singleton)',
    'serve: orders/Database <- DatabaseTest (singleton)',
  ])
})

test('A Layer whose tag did not resolve is reported where TypeScript says why, not left out silently', async () => {
  const extraction = await extract('effect-unresolved', ['app.ts', 'tags.ts'])
  assert.deepEqual(extraction.warnings, [
    {
      path: 'app.ts',
      line: 4,
      code: 'TS2304',
      message:
        "The services of the Layer `DatabaseLive` didn't resolve (`unknown`), so the graph leaves out what it provides or requires. First: Cannot find name 'Database'.",
    },
  ])
})

test('Effect registrations follow tag and Layer identity as Effect builds them', async () => {
  const extraction = await extract('effect-identity', ['app.ts'])
  assert.equal(extraction.warnings, undefined)
  assert.deepEqual(wiring(extraction).registrations, [
    // A bootstrap called twice runs its provision on each call.
    'bootstrap: orders/Database <- DatabaseLive (scoped)',
    // The fresh Layer inside `Composed` is built once with it; the Layer beside it is the provision's own.
    'composedTwice: config/Host <- HostLive (singleton)',
    'composedTwice: orders/Database <- DatabaseLive (transient)',
    // A fresh Layer reached twice is built twice.
    'freshTwice #2: orders/Database <- DatabaseLive (transient)',
    'freshTwice: orders/Database <- DatabaseLive (transient)',
    // Instances of one class hold Layers of their own.
    'instances #2: orders/Database <- second.live (singleton)',
    'instances: orders/Database <- first.live (singleton)',
    // Each tag keys its own service, though two share a type and one names a primitive.
    'mail: config/Host <- HostLive (singleton)',
    'mail: mail/Primary <- PrimaryLive (singleton)',
    'mail: mail/Secondary <- SecondaryLive (singleton)',
    'pipedTwice #2: orders/Database <- DatabaseLive (transient)',
    'pipedTwice: orders/Database <- DatabaseLive (transient)',
  ])
})

test('A value composed into a Layer that did not resolve is reported beside what did', async () => {
  const extraction = await extract('effect-unresolved-composition', ['app.ts'])
  assert.deepEqual(wiring(extraction).registrations, ['serve: orders/Database <- DatabaseLive (singleton)'])
  assert.deepEqual(extraction.warnings, [
    {
      path: 'app.ts',
      line: 13,
      code: 'TS2304',
      message:
        "The services of the value `MissingLayer` composed into a Layer didn't resolve, so the graph leaves out what it provides or requires. First: Cannot find name 'MissingLayer'.",
    },
  ])
})
