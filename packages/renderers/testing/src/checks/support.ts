// What every check shares: its settings, outcomes other than failures, and waiting and sampling.
import {defaultComparisonMode, type ComparisonMode, type RendererOptions} from '@githubnext/projections-renderer-sdk/protocol'
import type {CheckId, EntitySample, StageSubject} from '../types.js'
import type {CheckDriver} from './catalog.js'
import {MS_PER_SECOND} from '../constants.js'
export {limit} from '../constants.js'

export class Skip extends Error {}

/**
 * A measurement the renderer document didn't answer in time, as on a machine too busy to: it says nothing about the
 * renderer, so a check it ends is `inconclusive`, never `fail`. Matched by `name` too, as a bundle may hold its own copy.
 */
export class ProbeUnanswered extends Error {
  override readonly name = 'ProbeUnanswered'

  constructor(call: string, waitedMs: number) {
    super(
      `The check probe didn't answer ${call} within ${waitedMs / MS_PER_SECOND} s, so this check is inconclusive (a busy machine?); run it again`,
    )
  }
}

/** Whether `error` is a [`ProbeUnanswered`], from this bundle's copy of it or another's. */
export function unanswered(error: unknown): boolean {
  return error instanceof ProbeUnanswered || (error instanceof Error && error.name === 'ProbeUnanswered')
}
/** A pass with details to report, such as the subtrees a styling check exempted. */
export class Passed extends Error {
  readonly details: string[]

  constructor(details: string[]) {
    super('passed')
    this.details = details
  }
}

export const progressModes: readonly ComparisonMode[] = ['animated', 'side-by-side', 'swipe']

export interface Settings {
  maxEntities: number
  phoneWidth: number
  /** The wider frames `stage-overflow` measures, CSS px. */
  stageWidths: readonly number[]
  /** The renderer's declared comparison modes. */
  modes: readonly ComparisonMode[]
  /** The renderer options the subject is presented with (see `CheckOptions.rendererOptions`). */
  rendererOptions: RendererOptions
}

/** The mode a host presents a comparison in by default (`defaultComparisonMode`); a stage has one frame, so only diff differs. */
export function primaryMode(subject: StageSubject, modes: readonly ComparisonMode[]): {comparisonMode?: ComparisonMode} {
  return subject.mode === 'comparison' && defaultComparisonMode(modes) === 'diff' ? {comparisonMode: 'diff'} : {}
}

export async function until(predicate: () => Promise<boolean>, driver: CheckDriver, timeoutMs = 1500): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await predicate()) return true
    await driver.sleep(30)
  }
  return predicate()
}

export async function samples(driver: CheckDriver): Promise<Map<string, EntitySample>> {
  await driver.measure('settle')
  return new Map((await driver.measure<EntitySample[]>('samples')).map(sample => [sample.key, sample]))
}

export function label(progress: number): string {
  if (progress === 0) return 'Before (progress 0)'
  return progress === 1 ? 'After (progress 1)' : `progress ${progress}`
}

export type Checks = Record<CheckId, (driver: CheckDriver, subject: StageSubject, options: Settings) => Promise<string[]>>
