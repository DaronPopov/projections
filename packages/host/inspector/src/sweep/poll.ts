// Lifecycle for the history sweep grid: fetches the latest sweep once, starts one on request (or immediately if a
// host opens the grid to sweep), and polls a running sweep 1s after each response. Keeps at most one request in
// flight, reports and retries failed polls, and cancels everything when the grid unmounts.
import {after, defineMachine, emit, ignore} from '@githubnext/projections-machine'
import type {Sweep} from '../types.js'

/** Fields shown in every state: the latest sweep (`undefined` before the first response) and any error. */
interface Shown {
  readonly sweep: Sweep | null | undefined
  readonly error: string | undefined
}

/**
 * `loading`: initial fetch; auto-starts a sweep of `autoStart` changes if none exists. `idle`: no sweep is running.
 * `starting`: a sweep has been requested. `waiting` and `reading`: a sweep is running and polled 1s after each
 * response (`round` counts poll cycles).
 */
export type SweepPoll =
  | (Shown & {readonly kind: 'loading'; readonly autoStart: number | null})
  | (Shown & {readonly kind: 'idle'})
  | (Shown & {readonly kind: 'starting'})
  | (Shown & {readonly kind: 'waiting'; readonly round: number})
  | (Shown & {readonly kind: 'reading'; readonly round: number})

export type SweepPollEvent =
  /** A poll returned the latest sweep, or `null` if none exists. */
  | {readonly type: 'read'; readonly sweep: Sweep | null}
  /** Fetching or starting a sweep failed. */
  | {readonly type: 'failed'; readonly message: string}
  /** The user requested a sweep of the last `count` changes. */
  | {readonly type: 'run'; readonly count: number}
  /** The requested sweep has started. */
  | {readonly type: 'started'}
  /** One second has elapsed since the last response; poll again. */
  | {readonly type: 'due'}

/** Start a sweep of the last `count` changes, cancelling any prior sweep on the server. */
export interface SweepPollEffect {
  readonly type: 'start'
  readonly key: 'start'
  readonly count: number
}

/** Fetch the latest sweep once and emit `read` or `failed`. */
export interface SweepPollActivity {
  readonly type: 'read'
  readonly key: string
}

/** Delay in ms before polling a running sweep again after a response. */
export const sweepPollMs = 1000

/** Next state after a response: wait 1s to poll again while running, otherwise idle. */
const settle = (sweep: Sweep | null, round: number): SweepPoll =>
  sweep?.status === 'running' ? {kind: 'waiting', sweep, error: undefined, round} : {kind: 'idle', sweep, error: undefined}

const start = (state: SweepPoll, count: number) =>
  emit<SweepPoll, SweepPollEffect>({kind: 'starting', sweep: state.sweep, error: undefined}, {type: 'start', key: 'start', count})

export const sweepPollMachine = defineMachine<SweepPoll, SweepPollEvent, SweepPollEffect, SweepPollActivity>()({
  states: {
    loading: {
      on: {
        read: (state, {sweep}) => (!sweep && state.autoStart !== null ? start({...state, sweep}, state.autoStart) : settle(sweep, 0)),
        failed: (state, {message}) => ({kind: 'idle', sweep: state.sweep, error: message}),
        run: (state, {count}) => start(state, count),
        started: ignore,
        due: ignore,
      },
      activities: () => [{type: 'read', key: 'read:first'}],
    },
    idle: {
      on: {read: ignore, failed: ignore, run: (state, {count}) => start(state, count), started: ignore, due: ignore},
    },
    starting: {
      on: {
        read: ignore,
        failed: (state, {message}) => ({kind: 'idle', sweep: state.sweep, error: message}),
        run: ignore,
        // Until the first read answers, the grid still shows the sweep before.
        started: state => ({kind: 'reading', sweep: state.sweep, error: undefined, round: 0}),
        due: ignore,
      },
    },
    waiting: {
      on: {
        read: ignore,
        failed: ignore,
        run: (state, {count}) => start(state, count),
        started: ignore,
        due: state => ({...state, kind: 'reading'}),
      },
      activities: state => [after(`due:${state.round}`, sweepPollMs, {type: 'due'})],
    },
    reading: {
      on: {
        read: (state, {sweep}) => settle(sweep, state.round + 1),
        // The sweep may still be running: say why the read failed, and try again in a second.
        failed: (state, {message}) => ({kind: 'waiting', sweep: state.sweep, error: message, round: state.round + 1}),
        run: (state, {count}) => start(state, count),
        started: ignore,
        due: ignore,
      },
      activities: state => [{type: 'read', key: `read:${state.round}`}],
    },
  },
})
