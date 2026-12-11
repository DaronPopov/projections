import {test} from 'node:test'
import assert from 'node:assert/strict'

test('relationship labels use endpoint labels and a unicode arrow', async () => {
  const {entityLabels, relationshipLabel} = await import('../dist/presentation.js')
  const labels = entityLabels(
    {entities: [{id: 'api', kind: 'service', label: 'API'}]},
    {
      entities: [
        {id: 'api', kind: 'service', label: 'Old API'},
        {id: 'queue', kind: 'queue'},
      ],
    },
  )
  assert.equal(labels('api'), 'API')
  assert.equal(labels('queue'), 'queue')
  assert.equal(relationshipLabel({from: 'api', to: 'queue', kind: 'publishes'}, labels), 'API → queue (publishes)')
  assert.equal(relationshipLabel({from: 'api', to: 'queue', kind: 'Edge'}, labels), 'API → queue')
  assert.equal(relationshipLabel({from: 'x', to: 'y', kind: 'calls'}), 'x → y (calls)')
  assert.equal(relationshipLabel({from: 'api', to: 'queue', kind: 'publishes', label: 'Orders'}, labels), 'Orders')
})

test("relationship names always name the ends and kind, then the relationship's own label", async () => {
  const {entityLabels, relationshipName} = await import('../dist/presentation.js')
  const labels = entityLabels({
    entities: [
      {id: 'crate:api', kind: 'crate', label: 'api'},
      {id: 'crate:serde', kind: 'crate', label: 'serde'},
    ],
  })
  // A version range alone says nothing of what it connects.
  assert.equal(relationshipName({from: 'crate:api', to: 'crate:serde', kind: 'depends', label: '*'}, labels), 'api → serde (depends), *')
  assert.equal(relationshipName({from: 'crate:api', to: 'crate:serde', kind: 'depends'}, labels), 'api → serde (depends)')
  assert.equal(relationshipName({from: 'x', to: 'y', kind: 'edge', label: '443'}), 'x → y, 443')
})

test('label runs follow the declaration: parts, then the whole label, then the kind, then code', async () => {
  const {labelRuns, runsFormat} = await import('../dist/presentation.js')
  const route = {kind: 'route', label: 'GET /users'}
  const parts = [
    {text: 'GET', format: 'text'},
    {text: ' ', format: 'text'},
    {text: '/users', format: 'code'},
  ]
  const mixed = [
    {text: 'GET ', format: 'text'},
    {text: '/users', format: 'code'},
  ]
  assert.deepEqual(labelRuns({...route, labelParts: parts, labelFormat: 'code'}), mixed)
  assert.equal(runsFormat(mixed), 'mixed')
  assert.deepEqual(labelRuns({...route, labelFormat: 'text'}), [{text: 'GET /users', format: 'text'}])
  assert.deepEqual(labelRuns(route), [{text: 'GET /users', format: 'code'}])
  // Parts that don't join to the label give way to the whole label.
  assert.deepEqual(labelRuns({...route, labelFormat: 'text', labelParts: [{text: 'GET', format: 'code'}]}), [
    {text: 'GET /users', format: 'text'},
  ])
  assert.deepEqual(labelRuns({kind: 'route', label: ''}), [])
  assert.equal(runsFormat([]), 'code')

  const scenarios = {vocabularies: ['scenarios/v0']}
  assert.deepEqual(labelRuns({kind: 'scenario', label: 'Renamed service'}, scenarios), [{text: 'Renamed service', format: 'text'}])
  assert.deepEqual(labelRuns({kind: 'scenario', label: 'x', labelFormat: 'code'}, scenarios), [{text: 'x', format: 'code'}])
  // A vocabulary declares entity kinds apart from relationship kinds.
  assert.deepEqual(labelRuns({kind: 'scenario', label: 'x', from: 'a', to: 'b'}, scenarios), [{text: 'x', format: 'code'}])
  assert.deepEqual(labelRuns({kind: 'scenario', label: 'x'}), [{text: 'x', format: 'code'}])
})
