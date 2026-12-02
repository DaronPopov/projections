import {test} from 'node:test'
import assert from 'node:assert/strict'
import {regionRuns} from '../dist/index.js'

test('neighbouring rows marked the same way join into one run, edged only where it starts and ends', () => {
  assert.deepEqual(regionRuns(['added', 'added', undefined, 'removed', 'added']), [
    {className: 'pk-region pk-region-run', 'data-change': 'added', 'data-run-start': ''},
    {className: 'pk-region pk-region-run', 'data-change': 'added', 'data-run-end': ''},
    {},
    {className: 'pk-region pk-region-run', 'data-change': 'removed', 'data-run-start': '', 'data-run-end': ''},
    {className: 'pk-region pk-region-run', 'data-change': 'added', 'data-run-start': '', 'data-run-end': ''},
  ])
})
