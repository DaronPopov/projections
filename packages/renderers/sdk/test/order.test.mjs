import {test} from 'node:test'
import assert from 'node:assert/strict'
import {compareIds} from '../dist/order.js'

test('IDs sort in code-unit order, as the Engine sorts them, not by locale', () => {
  assert.deepEqual(['b', 'a', 'B', 'é', 'a2', 'a10'].toSorted(compareIds), ['B', 'a', 'a10', 'a2', 'b', 'é'])
  assert.equal(compareIds('same', 'same'), 0)
  assert.equal(compareIds('a', 'b'), -1)
  assert.equal(compareIds('b', 'a'), 1)
})
