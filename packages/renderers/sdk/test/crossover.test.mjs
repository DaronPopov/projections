import {test} from 'node:test'
import assert from 'node:assert/strict'
import {comparisonSide, showsAfter, shownSide} from '../dist/crossover.js'

test('a crossfade shows its before side until the crossover, and its after side from it', () => {
  assert.equal(showsAfter(0), false)
  assert.equal(showsAfter(0.49), false)
  assert.equal(showsAfter(0.5), true)
  assert.equal(showsAfter(0.51), true)
  assert.equal(showsAfter(1), true)
})

test('a row on both sides turns at the crossover; a row on one side shows that side throughout', () => {
  const both = {before: 'b', after: 'a'}
  assert.equal(shownSide(both, 0.49), 'before')
  assert.equal(shownSide(both, 0.5), 'after')
  for (const progress of [0, 0.49, 0.5, 1]) {
    assert.equal(shownSide({after: 'a'}, progress), 'after')
    assert.equal(shownSide({before: 'b'}, progress), 'before')
  }
})

test("a frame shows one extraction's revision, a diff's both, and an animation's side by its progress", () => {
  assert.equal(comparisonSide({comparing: false, diff: false, progress: 0}), 'after')
  assert.equal(comparisonSide({comparing: true, diff: true, progress: 0}), 'diff')
  assert.equal(comparisonSide({comparing: true, diff: false, progress: 0.49}), 'before')
  assert.equal(comparisonSide({comparing: true, diff: false, progress: 0.5}), 'after')
})
