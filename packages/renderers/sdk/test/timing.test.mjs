import {test} from 'node:test'
import assert from 'node:assert/strict'
import {windowProgress} from '../dist/timing.js'

test('progress through a window is 0 before it, one half at its centre and 1 after it', () => {
  assert.equal(windowProgress(0.125, 0.5, 0.25), 0)
  assert.equal(windowProgress(0.25, 0.5, 0.25), 0)
  assert.equal(windowProgress(0.375, 0.5, 0.25), 0.25)
  assert.equal(windowProgress(0.5, 0.5, 0.25), 0.5)
  assert.equal(windowProgress(0.75, 0.5, 0.25), 1)
  assert.equal(windowProgress(0.875, 0.5, 0.25), 1)
})

test('a window with no width is a step at its time', () => {
  assert.equal(windowProgress(0.49, 0.5, 0), 0)
  assert.equal(windowProgress(0.5, 0.5, 0), 1)
  assert.equal(windowProgress(0.51, 0.5, 0), 1)
})

test('a window whose radius is not a positive number is a step at its time, as stepProgress always read it', () => {
  assert.equal(windowProgress(0.5, 0.5, Number.NaN), 1)
  assert.equal(windowProgress(0.49, 0.5, Number.NaN), 0)
  assert.equal(windowProgress(0.5, 0.5, -0.1), 1)
  assert.equal(windowProgress(0.49, 0.5, -0.1), 0)
})
