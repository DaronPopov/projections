import {test} from 'node:test'
import assert from 'node:assert/strict'
import {samePoint} from '../dist/tolerance.js'

test('two points closer than half a layout unit are the same one; half a unit apart, they are two', () => {
  assert.equal(samePoint({x: 10, y: 20}, {x: 10.3, y: 20.3}), true)
  assert.equal(samePoint({x: 10, y: 20}, {x: 10.5, y: 20}), false)
  assert.equal(samePoint({x: 10, y: 20}, {x: 10, y: 20}), true)
})
