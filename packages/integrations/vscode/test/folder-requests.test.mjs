// Unit tests of the folder model's backend answers (`folder-model/requests.ts`), loaded from source with Node's type
// stripping.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {committedDefinitions} from '../src/folder-model/requests.ts'

const refused = {status: 422, body: {diagnostics: [{message: 'Definition path must be a regular directory'}]}}

test("HEAD's definitions read, are absent without commits, or fail with why", () => {
  const read = committedDefinitions({status: 200, body: {definitions: [], invalid: []}}, true)
  assert.equal(read.state, 'read')
  // No commits: there are no committed definitions, and nothing failed.
  assert.deepEqual(committedDefinitions(refused, false), {state: 'absent'})
  // With commits, a refusal is a failure, not "no commits".
  assert.deepEqual(committedDefinitions(refused, true), {state: 'failed', reason: 'Definition path must be a regular directory'})
  const unreachable = committedDefinitions({unreachable: 'The backend stopped'}, true)
  assert.equal(unreachable.state, 'failed')
  assert.match(unreachable.state === 'failed' ? unreachable.reason : '', /The backend stopped/u)
  const garbled = committedDefinitions({status: 200, body: {definitions: 'not a list'}}, true)
  assert.equal(garbled.state, 'failed')
})
