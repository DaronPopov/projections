import {test} from 'node:test'
import assert from 'node:assert/strict'
import {buildDiModel} from '../node_modules/.cache/test/model.js'
import {effectTagNames} from '../node_modules/.cache/test/effect-tags.js'
import {diComposition} from '../node_modules/.cache/test/union.js'
import {compared} from './engine.mjs'
import {shortTypeName} from '../node_modules/.cache/test/type-name.js'

test('a closed generic type reads with its arguments, each without its namespace', () => {
  const cases = [
    ['IOptions`1[Workbench.Storage.InventoryOptions]', 'IOptions<InventoryOptions>'],
    ['Microsoft.Extensions.Options.IOptions<Workbench.Storage.InventoryOptions>', 'IOptions<InventoryOptions>'],
    // Several arguments, nested generics and arrays, in reflection and source form.
    [
      'System.Collections.Generic.Dictionary`2[System.String,System.Collections.Generic.List`1[Workbench.Item]]',
      'Dictionary<String, List<Item>>',
    ],
    ['Dictionary<string, List<Workbench.Item[]>>', 'Dictionary<string, List<Item[]>>'],
    // Assembly-qualified arguments, each in its own brackets.
    [
      'Workbench.ICache`1[[Workbench.Storage.Inventory, Workbench, Version=1.0.0.0, Culture=neutral, PublicKeyToken=null]]',
      'ICache<Inventory>',
    ],
    // Plain and open generic names, as before; a nested type keeps its outer one.
    ['Workbench.Storage.InventoryStore', 'InventoryStore'],
    ['Workbench.IRepository`1', 'IRepository'],
    ['Workbench.Outer+Inner', 'Outer+Inner'],
    // A nested type's arguments go to the types that declare them, in order.
    ['Workbench.Outer`1+Inner[System.String]', 'Outer<String>+Inner'],
    ['Workbench.Outer`1+Inner`1[System.String,Workbench.Item]', 'Outer<String>+Inner<Item>'],
    [
      'Workbench.Outer`1+Inner`2[[System.String, mscorlib],[Workbench.Item, Workbench],[System.Int32, mscorlib]]',
      'Outer<String>+Inner<Item, Int32>',
    ],
    ['Workbench.Outer`1+Inner`1', 'Outer+Inner'],
    ['Workbench.Item[]', 'Item[]'],
  ]
  for (const [name, shown] of cases) assert.equal(shortTypeName(name), shown, name)
})

test("a name it can't read is shortened at its last dot", () => {
  assert.equal(shortTypeName('Workbench.Broken`1[Workbench.Item'), 'Item')
})

test("a closed generic service's card names it whole", () => {
  const options = 'Microsoft.Extensions.Options.IOptions`1[Workbench.Storage.InventoryOptions]'
  const model = buildDiModel({
    entities: [
      {id: 'service:options', kind: 'service', label: options, data: {key: 'unkeyed'}},
      {id: 'service:options:registration:0', kind: 'registration', label: `${options} [0]`, data: {lifetime: 'Singleton', ordinal: 0}},
    ],
    relationships: [{id: 'registration:options', kind: 'registration', from: 'service:options', to: 'service:options:registration:0'}],
  })
  const unit = model.units.find(item => item.id === 'service:options')
  assert.equal(unit.implementation, 'IOptions<InventoryOptions>')
})

test('anonymous Effect service cards show readable names from their tags', () => {
  const model = buildDiModel({
    entities: [
      {
        id: 'service:health',
        kind: 'service',
        label: '__type',
        data: {type: '__type', token: 'adobe-mcp/BridgeHealth', tokenKind: 'effect-tag'},
      },
      {
        id: 'service:bridge',
        kind: 'service',
        label: '__object',
        data: {type: '__object', token: 'example.com/adobe/PremiereBridge', tokenKind: 'effect-tag'},
      },
      {
        id: 'service:named',
        kind: 'service',
        label: 'Named',
        data: {type: 'Example.Named', token: 'example.com/Named', tokenKind: 'effect-tag'},
      },
      {id: 'service:no-tag', kind: 'service', label: '__type', data: {type: '__type', tokenKind: 'effect-tag'}},
      {id: 'registration:health', kind: 'registration', label: 'health', data: {implementation: 'HealthLive'}},
      {id: 'registration:bridge', kind: 'registration', label: 'bridge', data: {}},
    ],
    relationships: [
      {id: 'list:health', kind: 'registration', from: 'service:health', to: 'registration:health'},
      {id: 'list:bridge', kind: 'registration', from: 'service:bridge', to: 'registration:bridge'},
    ],
  })
  const [bridge, health, named, noTag] = model.units
  assert.equal(bridge.id, 'service:bridge')
  assert.equal(bridge.implementation, 'PremiereBridge')
  assert.equal(bridge.entries[0].implementation, 'PremiereBridge')
  assert.equal(health.contract, 'BridgeHealth')
  assert.equal(health.implementation, 'HealthLive')
  assert.equal(named.service, 'Named')
  assert.equal(noTag.service, '__type')
})

test('Effect tags that would read the same keep the leading parts that tell them apart', () => {
  const names = effectTagNames([
    'billing/Cache',
    'search/Cache',
    'app/a/Store',
    'app/b/Store',
    'Clock',
    'time/Clock',
    'adobe-mcp/BridgeHealth',
  ])
  assert.equal(names.get('billing/Cache'), 'billing/Cache')
  assert.equal(names.get('search/Cache'), 'search/Cache')
  assert.equal(names.get('app/a/Store'), 'a/Store')
  assert.equal(names.get('app/b/Store'), 'b/Store')
  assert.equal(names.get('Clock'), 'Clock')
  assert.equal(names.get('time/Clock'), 'time/Clock')
  assert.equal(names.get('adobe-mcp/BridgeHealth'), 'BridgeHealth')
  const empty = effectTagNames(['Cache', '/Cache', 'billing/', 'billing//Cache'])
  assert.equal(empty.get('Cache'), 'Cache')
  assert.equal(empty.get('/Cache'), '/Cache')
  assert.equal(empty.get('billing/'), 'billing/')
  assert.equal(empty.get('billing//Cache'), 'billing//Cache')
})

const effectService = (name, token) => ({
  id: `service:${name}`,
  kind: 'service',
  label: '__type',
  data: {type: '__type', token, tokenKind: 'effect-tag'},
})
const effectExtraction = entities => ({
  protocolVersion: 0,
  schema: 'architecture/v0',
  vocabularies: ['dependency-injection/v0'],
  entities,
  relationships: [],
})

test("anonymous Effect services whose tags end the same show their tags' prefixes; a lone one keeps its short name", () => {
  const model = buildDiModel({
    entities: [effectService('billing', 'billing/Cache'), effectService('search', 'search/Cache'), effectService('clock', 'time/Clock')],
    relationships: [],
  })
  const names = Object.fromEntries(model.units.map(unit => [unit.id, unit.implementation]))
  assert.deepEqual(names, {'service:billing': 'billing/Cache', 'service:clock': 'Clock', 'service:search': 'search/Cache'})
})

test('an Effect service reads the same in both revisions when only one of them has a tag it collides with', async () => {
  const before = effectExtraction([effectService('billing', 'billing/Cache')])
  const after = effectExtraction([effectService('billing', 'billing/Cache'), effectService('search', 'search/Cache')])
  const composition = diComposition((await compared(before, after)).model)
  const billing = composition.ids.find(id => composition.before.get(id)?.serviceId !== undefined)
  assert.equal(composition.before.get(billing).implementation, 'billing/Cache')
  assert.equal(composition.after.get(billing).implementation, 'billing/Cache')
  assert.equal(composition.statuses.get(billing).status, 'unchanged')
  assert.equal(buildDiModel(before).units[0].implementation, 'Cache')
})
