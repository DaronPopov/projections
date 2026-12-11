import {test} from 'node:test'
import assert from 'node:assert/strict'
// `npm test` compiles src/ (without the browser entry) to this cache directory first.
import {snapToEnds} from '../node_modules/.cache/test/transition.js'

test('a crossfade within rounding of either end settles exactly there', () => {
  assert.equal(snapToEnds(0), 0)
  assert.equal(snapToEnds(1e-10), 0)
  assert.equal(snapToEnds(1 - 1e-10), 1)
  assert.equal(snapToEnds(1), 1)
})

test('a crossfade measurably between its ends is kept as it is', () => {
  assert.equal(snapToEnds(1e-8), 1e-8)
  assert.equal(snapToEnds(0.5), 0.5)
  assert.equal(snapToEnds(1 - 1e-8), 1 - 1e-8)
})
