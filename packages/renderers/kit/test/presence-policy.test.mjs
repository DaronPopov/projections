import {test} from 'node:test'
import assert from 'node:assert/strict'
import {onSide, presenceOpacity, presenceStatus, sideOf, statusOnSide} from '../dist/policy.js'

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

test('a pane shows its own revision; the diff shows After, or Before when After has none', () => {
  const both = {before: 'b', after: 'a'}
  assert.equal(sideOf(both, 'before'), 'b')
  assert.equal(sideOf(both, 'after'), 'a')
  assert.equal(sideOf(both, 'diff'), 'a')
  assert.equal(sideOf({before: 'b'}, 'diff'), 'b')
  assert.equal(sideOf({before: 'b'}, 'after'), undefined)
})

test('the diff draws every item; a pane only the items its revision has', () => {
  assert.ok(onSide({before: 1}, 'diff'))
  assert.ok(onSide({before: 1}, 'before'))
  assert.ok(!onSide({before: 1}, 'after'))
  assert.ok(onSide({after: 1}, 'after'))
})

test('Before draws all but additions, After all but removals, the diff everything', () => {
  for (const status of ['unchanged', 'modified']) for (const side of ['before', 'after', 'diff']) assert.ok(statusOnSide(status, side))
  assert.ok(!statusOnSide('added', 'before'))
  assert.ok(statusOnSide('added', 'after'))
  assert.ok(!statusOnSide('removed', 'after'))
  assert.ok(statusOnSide('removed', 'before'))
  assert.ok(statusOnSide('added', 'diff') && statusOnSide('removed', 'diff'))
})

test('something in both revisions is wholly present; one in a single revision fades out or in with progress', () => {
  assert.equal(presenceOpacity(true, true, 0.3), 1)
  assert.equal(presenceOpacity(true, false, 0.25), 0.75)
  assert.equal(presenceOpacity(false, true, 0.25), 0.25)
  assert.equal(presenceOpacity(false, false, 0.25), 0.25)
})
