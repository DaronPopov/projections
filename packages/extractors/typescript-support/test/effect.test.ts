import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {test} from 'node:test'
import {collectTypeScript} from './support.ts'

const directory = fileURLToPath(new URL('./fixtures/effect/', import.meta.url))

test('Effect Layers expose service requirements and produce independent registrations at each provision', async () => {
  const definition = {id: 'services', extractor: 'effect-di', renderer: 'dependency-injection', inputs: {tsconfig: 'tsconfig.json'}}
  const extraction = await collectTypeScript({
    extractor: 'effect-di',
    files: ['orders.ts', 'tsconfig.json'],
    checkout: fileURLToPath(new URL('../../../../', import.meta.url)),
    input: {
      protocolVersion: 0,
      projection: {id: definition.id, definition},
      repository: {root: directory, mode: 'materialized', revision: {kind: 'commit', commit: 'fixture', ref: 'HEAD', dirty: false}},
      capabilities: {trusted: false, network: false},
    },
  })
  assert.deepEqual(extraction.vocabularies, ['dependency-injection/v0'])
  const database = extraction.entities.find(item => item.kind === 'service' && item.label === 'Database')
  const orders = extraction.entities.find(item => item.kind === 'service' && item.label === 'Orders')
  assert.ok(database)
  assert.ok(orders)
  const lifetimes = (service: string) =>
    extraction.relationships
      .filter(edge => edge.kind === 'registration' && edge.from === service)
      .map(edge => extraction.entities.find(item => item.id === edge.to)?.data?.lifetime)
      .filter(value => typeof value === 'string')
      .toSorted((a, b) => a.localeCompare(b))
  assert.deepEqual(lifetimes(database.id), ['scoped', 'scoped', 'scoped', 'transient', 'transient'])
  assert.deepEqual(lifetimes(orders.id), ['scoped', 'singleton'])
  const dependencies = extraction.relationships.filter(edge => edge.kind === 'dependsOn')
  assert.equal(dependencies.length, 2)
  assert.ok(dependencies.every(edge => edge.to === database.id && edge.confidence === 'derived'))
})
