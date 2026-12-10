// Placing presented steps on the progress axis: windows, holds, reading time and emphasis.
import type {PresentedStep} from './steps.js'
import {EDGE_HEADROOM, EMPHASIS_RISE, READ_RISE, STEP_GAP, stepHoldShare, timelineMiddle} from './constants.js'
export {stepHoldShare} from './constants.js'

/**
 * A step placed on the progress axis. The step changes only inside its window
 * `[time - radius, time + radius]`; windows never overlap, and consecutive
 * windows are separated by a hold of length `hold` in which nothing moves. A
 * step that takes something away in its direction of travel reads it first
 * (see `readingShare`): a still part of its window, its `lead` forward or its
 * `tail` for explicit reverse steps played backward, in which what is about
 * to leave is emphasized and read before it goes.
 */
export interface ScheduledStep extends PresentedStep {
  /** Centre of the step's window, in [0, 1]. */
  time: number
  /** Half-width of the step's window, its reading lead and tail included. */
  radius: number
  /** Length of the still interval between this window and a neighbouring one. */
  hold: number
  /**
   * Length of the still part at the start of the step's window (lowest
   * progress) in which what it removes is emphasized and read before it fades.
   * 0 or absent for a step that removes nothing, and travelling backward.
   */
  lead?: number
  /**
   * Length of the still part at the end of the step's window (highest
   * progress): an explicit reverse step played backward reads what it takes
   * away (the forward additions) there. 0 or absent otherwise.
   */
  tail?: number
  /**
   * The direction this schedule is travelled in: 1 forward (and for `mirror`
   * order either way), -1 for `explicit` `reverseSteps` played backward.
   */
  travel: 1 | -1
}

/**
 * The reading policy: how long, in step slots, a step that takes something
 * away keeps still to show it before it leaves. The step's emphasis rises over
 * the first fifth of its reading part and holds while nothing moves, so what
 * is about to disappear is readable (about a second at 1× speed with the host's
 * default pace, `timelineSlots`) before it fades and its gap closes. The other
 * changes need no reading part: an arrival fades in already emphasized and
 * stays so through the hold after its step until the host's endpoint fade, and
 * a change that stays is emphasized as it changes. This is the one place
 * reading time is decided; renderers never add their own.
 */
export const readingShare = 1

function unit(value: number): number {
  if (!Number.isFinite(value)) throw new RangeError('Progress must be a finite number')
  return Math.max(0, Math.min(1, value))
}

/** A step's slots (`PresentedStep.slots`): 0, or at least 1; 1 when absent or not a finite number. */
function slotsOf(step: unknown): number {
  const slots = typeof step === 'object' && step !== null && 'slots' in step ? step.slots : undefined
  if (typeof slots !== 'number' || !Number.isFinite(slots)) return 1
  return slots <= 0 ? 0 : Math.max(1, slots)
}

/**
 * Turns ordered steps into windows on [0, 1], separated by holds. Comparisons
 * carry order and grouping only; this presentation timing is the renderer's.
 * Each step's slot is `gap` wide (`slots` of them for a step that sets
 * `PresentedStep.slots`): its motion window takes the slot less `stepHoldShare`
 * of a gap, and the rest is a hold shared with its neighbour, so no step
 * begins before the previous one has finished and settled. A step `lead`
 * accepts gets a reading lead of `readingShare` slots before its motion, and
 * one `tail` accepts a reading tail as long after it. A step of 0 slots takes
 * no time: it has no window, hold or reading, and sits where its neighbours
 * meet, so the others are placed exactly as without it. Positions depend only
 * on the sequence and are centred on the midpoint, so reversing a sequence
 * mirrors its timeline exactly.
 */
export function compileTimeline<T>(
  steps: readonly T[],
  options: {lead?: (step: T) => boolean; tail?: (step: T) => boolean} = {},
): (T & {time: number; radius: number; hold: number; lead: number; tail: number; slots: number})[] {
  const placed = steps.map(step => {
    const slots = slotsOf(step)
    const lead = slots > 0 && options.lead?.(step) ? readingShare : 0
    const tail = slots > 0 && options.tail?.(step) ? readingShare : 0
    return {step, slots, lead, tail, length: slots + lead + tail}
  })
  const total = placed.reduce((sum, item) => sum + item.length, 0)
  const timed = placed.filter(item => item.slots > 0)
  // From the first timed step's centre to the last's, in slots, their reading included.
  const span = timed.length > 0 ? total - ((timed[0]?.slots ?? 0) + (timed.at(-1)?.slots ?? 0)) / 2 : 0
  const gap = Math.min(STEP_GAP, span > 0 ? (1 - 2 * EDGE_HEADROOM) / span : STEP_GAP)
  let before = 0
  return placed.map(({step, slots, lead, tail, length}) => {
    const centre = before + length / 2
    before += length
    return {
      ...step,
      time: timelineMiddle + gap * (centre - total / 2),
      radius: slots > 0 ? (gap * (slots - stepHoldShare) + gap * (lead + tail)) / 2 : 0,
      hold: slots > 0 ? gap * stepHoldShare : 0,
      lead: gap * lead,
      tail: gap * tail,
      slots,
    }
  })
}

const removes = (step: PresentedStep) => step.removes ?? step.kind === 'remove'
const adds = (step: PresentedStep) => step.adds ?? step.kind === 'add'

/**
 * How many step slots a schedule spans: each step's (`PresentedStep.slots`, one
 * when absent), plus its reading parts. Report it with the step ends
 * (`client.steps(ends, slots)`) so the host's default pace gives every slot the
 * same time, and reading never speeds up the motion around it.
 */
export function timelineSlots(schedule: readonly (Pick<ScheduledStep, 'hold' | 'lead' | 'tail'> & {slots?: number})[]): number {
  const gap = (schedule.find(step => step.hold > 0)?.hold ?? 0) / stepHoldShare
  const reading = gap > 0 ? schedule.reduce((sum, step) => sum + ((step.lead ?? 0) + (step.tail ?? 0)) / gap, 0) : 0
  const slots = schedule.reduce((sum, step) => sum + (step.slots ?? 1), 0)
  return Math.round((slots + reading) * 1e6) / 1e6
}

/** Whether a scheduled step takes time: one of 0 slots has neither window nor hold. */
const timed = (step: Pick<ScheduledStep, 'radius' | 'hold'>) => step.radius > 0 || step.hold > 0

/**
 * The steps placed on the progress axis, in ascending time. Playing forward,
 * or with `mirror` reverse order, uses the forward steps; playing backward
 * with `explicit` reverse order places `reverseSteps` so that the first one
 * happens first when leaving progress 1. Both schedules agree at the
 * endpoints, where every step has either not started or finished. A step that
 * removes something gets a reading lead; travelling backward through explicit
 * reverse steps, one that adds something gets a reading tail, the part that
 * backward travel enters first. Use a `DirectionLatch` to choose `direction`.
 */
export function scheduleSteps<S extends PresentedStep = PresentedStep>(
  order: {steps: readonly S[]; reverse: 'mirror' | 'explicit'; reverseSteps?: readonly S[] | undefined},
  direction: 1 | -1 = 1,
): (S & {time: number; radius: number; hold: number; lead: number; tail: number; travel: 1 | -1})[] {
  if (direction === -1 && order.reverse === 'explicit' && order.reverseSteps) {
    // Compiled in the order of travel, then mirrored: what reads first travelling backward lies at the high end.
    return compileTimeline(order.reverseSteps, {lead: adds})
      .map(step => ({...step, time: 1 - step.time, lead: step.tail, tail: step.lead, travel: -1 as const}))
      .toReversed()
  }
  return compileTimeline(order.steps, {lead: removes}).map(step => ({...step, travel: 1 as const}))
}

type Timed = Pick<ScheduledStep, 'time' | 'radius'> & Partial<Pick<ScheduledStep, 'lead' | 'tail' | 'travel'>>

/**
 * How much of the host's change highlighting a change in `step` shows at
 * `progress`: 0 until the step's window begins in the direction the schedule
 * is travelled (`travel`), then rising (over the first fifth of the reading
 * part travel enters, else over the start of the motion) to 1, where it stays
 * until the host's own endpoint fade. Earlier steps never pre-tint later
 * changes, and an explicit reverse order mirrors it. A change no step places
 * shows the host's highlighting unscaled.
 */
export function emphasisRise(step: Timed | undefined, progress: number): number {
  if (!step) return 1
  const t = unit(progress)
  const backward = step.travel === -1
  const reading = Math.max(0, (backward ? step.tail : step.lead) ?? 0)
  const length = reading > 0 ? reading * READ_RISE : 2 * motionWindow(step).radius * EMPHASIS_RISE
  const entered = backward ? step.time + step.radius - t : t - (step.time - step.radius)
  const share = length > 0 ? Math.max(0, Math.min(1, entered / length)) : entered < 0 || (entered === 0 && backward) ? 0 : 1
  return share * share * (3 - 2 * share)
}

/**
 * Progress values where a host may hold between steps: for each step, the
 * middle of the hold that follows it in the direction of travel (forward,
 * after its window; backward, before it), so seeking there always shows a
 * settled frame. Endpoints, and steps of 0 slots, are omitted.
 * Report them with `client.steps`.
 */
export function stepEnds(schedule: readonly Pick<ScheduledStep, 'time' | 'radius' | 'hold'>[], direction: 1 | -1 = 1): number[] {
  const ends = schedule
    .filter(timed)
    .map(step => (direction === 1 ? step.time + step.radius + step.hold / 2 : step.time - step.radius - step.hold / 2))
    .map(value => Math.round(value * 1e9) / 1e9)
    .filter(value => value > 0 && value < 1)
  return [...new Set(ends)].toSorted((a, b) => a - b)
}

/**
 * The still intervals of a schedule, in ascending order: before the first
 * window, between consecutive windows and after the last. Nothing driven by
 * the schedule moves inside them.
 */
export function stepHolds(schedule: readonly Pick<ScheduledStep, 'time' | 'radius'>[]): {start: number; end: number}[] {
  const bounds = [0, ...schedule.flatMap(step => (step.radius > 0 ? [step.time - step.radius, step.time + step.radius] : [])), 1]
  const holds: {start: number; end: number}[] = []
  for (let index = 0; index < bounds.length; index += 2) {
    if (bounds[index + 1]! > bounds[index]!) holds.push({start: bounds[index]!, end: bounds[index + 1]!})
  }
  return holds
}

/**
 * The part of a step's window in which things move: all of it, less its
 * reading lead and tail.
 */
export function motionWindow(step: Timed): {time: number; radius: number} {
  const lead = Math.max(0, step.lead ?? 0),
    tail = Math.max(0, step.tail ?? 0)
  if (!(lead + tail > 0)) return {time: step.time, radius: step.radius}
  return {time: step.time + (lead - tail) / 2, radius: Math.max(0, step.radius - (lead + tail) / 2)}
}

/**
 * Progress through a step's motion (`motionWindow`): 0 until it starts moving,
 * after any reading lead, and 1 once it stops, before any reading tail, so it
 * is constant in every hold and while reading. Measured from the centre, so
 * the middle of the motion is exactly one half. Ease it for motion.
 */
export function stepProgress(step: Timed, progress: number): number {
  const t = unit(progress)
  const {time, radius} = motionWindow(step)
  return radius > 0 ? Math.max(0, Math.min(1, 0.5 + (t - time) / (2 * radius))) : t < time ? 0 : 1
}

/**
 * Chooses which schedule a renderer presents. Under `mirror` order there is
 * only one. Under `explicit` order the schedule latches to the direction of
 * travel when progress leaves an endpoint and keeps it until progress reaches
 * an endpoint again, so reversing mid-transition never jumps to another
 * timeline. Keep one latch per document.
 */
export class DirectionLatch {
  #direction: 1 | -1 | undefined
  /**
   * The direction to present at `progress`, given the current playback `direction`: `1` at progress 0 or below, `-1`
   * at 1 or above, and in between the direction latched when progress left an endpoint (`direction` if it hasn't).
   */
  update(progress: number, direction: 1 | -1): 1 | -1 {
    if (progress <= 0) this.#direction = 1
    else if (progress >= 1) this.#direction = -1
    else this.#direction ??= direction
    return this.#direction
  }
}
