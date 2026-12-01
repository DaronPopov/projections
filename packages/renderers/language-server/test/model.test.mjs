import {test} from 'node:test'
import assert from 'node:assert/strict'
import {extractionModel} from '@githubnext/projections-renderer-kit'
import {buildSurface} from '../node_modules/.cache/test/model.js'

const message = (method, kind, direction, standard, extra = {}) => ({
  id: `message:${method}`,
  kind,
  label: method,
  data: {method, direction, standard, ...extra},
})
const extraction = entities => ({protocolVersion: 0, schema: 'graph/v0', entities, relationships: []})

test("the server's own bands come first, largest first, then standard LSP from lifecycle to $/", () => {
  const surface = buildSurface(
    extractionModel(
      extraction([
        message('$/cancelRequest', 'notification', 'toServer', true),
        message('textDocument/hover', 'request', 'toServer', true),
        message('initialize', 'request', 'toServer', true),
        message('test/runTests', 'request', 'toServer', false),
        message('fsharp/signature', 'request', 'toServer', false),
        message('fsharp/notifyWorkspace', 'notification', 'toEditor', false),
      ]),
    ),
    'after',
  )
  assert.deepEqual(
    surface.custom.map(band => band.title),
    ['fsharp/', 'test/'],
  )
  assert.deepEqual(
    surface.standard.map(band => band.title),
    ['lifecycle', 'textDocument/', '$/'],
  )
})

test('a band flows from requests to the server, through notifications, to what the server sends', () => {
  const surface = buildSurface(
    extractionModel(
      extraction([
        message('fsharp/z-from-server', 'request', 'toEditor', false),
        message('fsharp/y-notify', 'notification', 'toEditor', false),
        message('fsharp/x-both', 'notification', 'both', false),
        message('fsharp/w-tell', 'notification', 'toServer', false),
        message('fsharp/v-ask', 'request', 'toServer', false),
      ]),
    ),
    'after',
  )
  assert.deepEqual(
    surface.custom[0].messages.map(item => item.method),
    ['fsharp/v-ask', 'fsharp/w-tell', 'fsharp/x-both', 'fsharp/y-notify', 'fsharp/z-from-server'],
  )
})

test('a payload type is carried by the messages whose params, result or wrapped payload mention it', () => {
  const surface = buildSurface(
    extractionModel(
      extraction([
        message('fsharp/signature', 'request', 'toServer', false, {params: 'Position', result: 'PlainNotification option'}),
        message('test/testDiscoveryUpdate', 'notification', 'toEditor', false, {params: 'PlainNotification', carries: 'TestItem[]'}),
        {id: 'type:PlainNotification', kind: 'type', label: 'PlainNotification', data: {name: 'PlainNotification'}},
        {id: 'type:TestItem', kind: 'type', label: 'TestItem', data: {name: 'TestItem'}},
      ]),
    ),
    'after',
  )
  assert.deepEqual(surface.carriers.get('type:PlainNotification'), ['fsharp/signature', 'test/testDiscoveryUpdate'])
  assert.deepEqual(surface.carriers.get('type:TestItem'), ['test/testDiscoveryUpdate'])
})
