// The history sweep grid's lifecycle (`sweep/poll.ts`): the first read, starting a sweep, and reading a running sweep
// again, one read at a time, until it ends.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {explore} from '@githubnext/projections-machine/testing'
import {sweepPollMachine} from '../dist/ui/sweep/poll.js'

const running = {status: 'running', projections: [], changes: [], cells: []}
const done = {...running, status: 'done'}
const events = [
  {type: 'read', sweep: null},
  {type: 'read', sweep: running},
  {type: 'read', sweep: done},
  {type: 'failed', message: 'The server stopped'},
  {type: 'run', count: 20},
  {type: 'started'},
  {type: 'due'},
]
const reads = state => sweepPollMachine.activities(state).filter(activity => activity.type === 'read')

for (const autoStart of [null, 20]) {
  test(`a sweep is read one read at a time while it runs, and a failed read says why (autoStart ${autoStart})`, () => {
    explore(sweepPollMachine, {
      from: {kind: 'loading', sweep: undefined, error: undefined, autoStart},
      events,
      // Rounds grow without bound; past a few, the states repeat.
      key: state => JSON.stringify({...state, round: 'round' in state ? Math.min(state.round, 3) : undefined}),
      invariants: {
        'at most one read is in flight': state => reads(state).length <= 1,
        'a sweep is read again only while it runs': state =>
          state.kind !== 'waiting' || state.sweep?.status === 'running' || state.error !== undefined,
      },
      transitions: {
        'a failed read is shown, never dropped': ({from, event, to}) =>
          event.type !== 'failed' || !['loading', 'reading', 'starting'].includes(from.kind) || to.error === event.message,
        'a finished sweep stops the reading': ({from, event, to}) =>
          event.type !== 'read' || event.sweep !== done || !['loading', 'reading'].includes(from.kind) || to.kind === 'idle',
        "a read isn't waited for where none is in flight": ({from, event, to}) =>
          event.type !== 'read' || ['loading', 'reading'].includes(from.kind) || to === from,
        'only an empty first read starts a sweep by itself': ({from, event, effects}) =>
          !effects.length ||
          event.type === 'run' ||
          (from.kind === 'loading' && from.autoStart !== null && event.type === 'read' && !event.sweep),
      },
      complete: true,
    })
  })
}

test('a failed read of a running sweep is tried again a second later', () => {
  const reading = {kind: 'reading', sweep: running, error: undefined, round: 2}
  const failed = sweepPollMachine.transition(reading, {type: 'failed', message: 'busy'}).state
  assert.deepEqual(failed, {kind: 'waiting', sweep: running, error: 'busy', round: 3})
  assert.deepEqual(
    sweepPollMachine.activities(failed).map(activity => activity.ms),
    [1000],
  )
})
