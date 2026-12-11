import {test} from 'node:test'
import assert from 'node:assert/strict'
import {presenceStatus} from '../dist/policy.js'

test('an item in both revisions is unchanged, or modified when its content changed', () => {
  assert.equal(presenceStatus(true, true), 'unchanged')
  assert.equal(presenceStatus(true, true, true), 'modified')
})

test('an item in one revision only is removed or added, whatever its content', () => {
  assert.equal(presenceStatus(true, false), 'removed')
  assert.equal(presenceStatus(false, true), 'added')
  assert.equal(presenceStatus(true, false, true), 'removed')
  assert.equal(presenceStatus(false, true, true), 'added')
})

test('an item in neither end revision (a stage between them only) is unchanged', () => {
  assert.equal(presenceStatus(false, false), 'unchanged')
})
