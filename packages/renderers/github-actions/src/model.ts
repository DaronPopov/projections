// A workflow's data as the extractor writes it (`github-actions-jobs`), read defensively: extraction data is untrusted.
import type {Entity} from '@githubnext/projections-schemas'
import {serviceContainers, type ServiceContainer} from './services.js'
import {shortShaLength} from './constants.js'

/** Which revision a frame shows: `diff` draws both at once; a side-by-side pane or a single extraction shows one. */
export type Side = 'diff' | 'before' | 'after'

/** How an entry differs from the other revision: arrived, left, changed in place, or not at all. */
export type Mark = 'added' | 'removed' | 'modified' | 'unchanged'

/** One item of a list a card shows (an event's branch, an action, a constant matrix value), with its change. */
export interface Entry {
  key: string
  text: string
  mark: Mark
  /** The other revision's text, for one changed in place. */
  was?: string
}

export interface TriggerEvent {
  event: string
  filters: {key: string; values: string[]}[]
}

export interface ActionUse {
  action: string
  ref?: string
  count: number
}

export interface Run {
  values: Record<string, unknown>
  name?: string
  runsOn?: string[]
  /** A run an `include` entry adds of its own, outside the grid. */
  added: boolean
}

export interface MatrixData {
  dimensions: {key: string; values?: unknown[]; expression?: string}[]
  failFast?: unknown
  maxParallel?: unknown
  named: string[]
  runs?: Run[]
  /** The whole matrix is an expression (`${{ fromJSON(…) }}`). */
  expression?: string
  /** It would start more runs than Actions allows, so it isn't expanded. */
  exceeds?: number
  /** `include` or `exclude` as an expression. */
  includeExpression?: string
  excludeExpression?: string
  /** An `include` or `exclude` entry only a run can match (`include: os: ${{ inputs.os }}`), so the runs are unknown. */
  unresolved?: string
}

export interface JobData {
  name?: string
  runsOn: string[]
  runnerGroup?: string
  timeoutMinutes?: unknown
  condition?: string
  /** `continue-on-error`: `true`, or an expression a run evaluates (`${{ matrix.experimental }}`). */
  continueOnError?: string
  environment?: string
  container?: string
  services: string[]
  /** What each service container runs, by service name: its image, ports and variables, as written. */
  serviceContainers: Record<string, ServiceContainer>
  uses?: string
  actions: ActionUse[]
  commands: number
  matrix?: MatrixData
}

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : {}
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const strings = (value: unknown): string[] => list(value).filter((item): item is string => typeof item === 'string')
const string = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined)

// Inside an object, a key with a space, or a string that could be read as part of the object around it, is quoted, so
// no two values read alike: the text is the value's identity in the grid.
const word = (text: string, spaced: boolean) =>
  text === '' || /[{}"·]/u.test(text) || (!spaced && /\s/u.test(text)) ? JSON.stringify(text) : text

/**
 * A JSON value as text: a string as it is, an object (such as a matrix value that pairs versions) as its keys and values
 * in braces (`{os ubuntu · otp 27}`), anything else as JSON.
 */
export function asText(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    const pairs = Object.entries(value).map(
      ([key, item]) => `${word(key, false)} ${typeof item === 'string' ? word(item, true) : asText(item)}`,
    )
    return `{${pairs.join(' · ')}}`
  }
  // `JSON.stringify` gives nothing for undefined, which reads as nothing.
  return value === undefined ? '' : JSON.stringify(value)
}

/** Whether a text holds an expression only a run can evaluate. */
export const hasExpression = (text: string) => text.includes('${{')

export function triggerEvents(entity: Entity | undefined): {workflow?: string; events: TriggerEvent[]} {
  const data = record(entity?.data)
  const workflow = string(data.workflow)
  return {
    ...(workflow !== undefined ? {workflow} : {}),
    events: list(data.events).flatMap(item => {
      const event = string(record(item).event)
      if (event === undefined) return []
      const filters = list(record(item).filters).flatMap(filter => {
        const key = string(record(filter).key)
        return key === undefined ? [] : [{key, values: strings(record(filter).values)}]
      })
      return [{event, filters}]
    }),
  }
}

function matrixData(value: unknown): MatrixData | undefined {
  if (value === undefined) return undefined
  const data = record(value)
  const dimensions = list(data.dimensions).flatMap(item => {
    const key = string(record(item).key)
    if (key === undefined) return []
    const expression = string(record(item).expression)
    const values = record(item).values
    return [{key, ...(Array.isArray(values) ? {values: list(values)} : {}), ...(expression !== undefined ? {expression} : {})}]
  })
  const runs = Array.isArray(data.runs)
    ? data.runs.map(item => {
        const run = record(item)
        const name = string(run.name)
        return {
          values: record(run.values),
          ...(name !== undefined ? {name} : {}),
          ...(Array.isArray(run.runsOn) ? {runsOn: strings(run.runsOn)} : {}),
          added: run.added === true,
        }
      })
    : undefined
  const expression = string(data.expression)
  const include = string(data.include)
  const exclude = string(data.exclude)
  return {
    dimensions,
    named: strings(data.named),
    ...('failFast' in data ? {failFast: data.failFast} : {}),
    ...('maxParallel' in data ? {maxParallel: data.maxParallel} : {}),
    ...(runs ? {runs} : {}),
    ...(expression !== undefined ? {expression} : {}),
    ...(typeof data.exceeds === 'number' ? {exceeds: data.exceeds} : {}),
    ...(include !== undefined ? {includeExpression: include} : {}),
    ...(exclude !== undefined ? {excludeExpression: exclude} : {}),
    ...(typeof data.unresolved === 'string' ? {unresolved: data.unresolved} : {}),
  }
}

export function jobData(entity: Entity | undefined): JobData {
  const data = record(entity?.data)
  const steps = record(data.steps)
  const optional = (key: string, value: string | undefined) => (value !== undefined ? {[key]: value} : {})
  const matrix = matrixData(data.matrix)
  return {
    ...optional('name', string(data.name)),
    runsOn: strings(data.runsOn),
    ...optional('runnerGroup', string(data.runnerGroup)),
    ...('timeoutMinutes' in data ? {timeoutMinutes: data.timeoutMinutes} : {}),
    ...optional('condition', 'if' in data ? asText(data.if) : undefined),
    ...optional('continueOnError', 'continueOnError' in data ? asText(data.continueOnError) : undefined),
    ...optional('environment', string(data.environment)),
    ...optional('container', string(data.container)),
    services: strings(data.services),
    serviceContainers: serviceContainers(data.serviceContainers),
    ...optional('uses', string(data.uses)),
    actions: list(steps.actions).flatMap(item => {
      const action = string(record(item).action)
      if (action === undefined) return []
      const ref = string(record(item).ref)
      const count = record(item).count
      return [{action, ...(ref !== undefined ? {ref} : {}), count: typeof count === 'number' ? count : 1}]
    }),
    commands: typeof steps.run === 'number' ? steps.run : 0,
    ...(matrix ? {matrix} : {}),
  }
}

/** A ref as a reviewer reads it: a commit SHA shortened to seven characters. */
export const shortRef = (ref: string) => (/^[0-9a-f]{40}$/iu.test(ref) ? ref.slice(0, shortShaLength) : ref)

/** Two revisions' keys as one order: the side's own first (Before's for the Before pane), else After's. */
export function orderFor(before: readonly string[], after: readonly string[], side: Side): string[] {
  return side === 'before' ? mergeOrder(after, before) : mergeOrder(before, after)
}

/**
 * Two revisions' lists as one, each item marked: in both (unchanged, or modified when its text differs), or in only
 * one. Order follows After, with what only Before has after the item it followed there. A side shows only its own.
 */
export function entries(
  before: readonly {key: string; text: string}[],
  after: readonly {key: string; text: string}[],
  side: Side,
): Entry[] {
  const old = new Map(before.map(item => [item.key, item.text]))
  const now = new Map(after.map(item => [item.key, item.text]))
  // A pane lists in its own revision's order, as it would with nothing to compare; the diff in After's.
  const merged = orderFor(
    before.map(item => item.key),
    after.map(item => item.key),
    side,
  )
  const all = merged.flatMap((key): Entry[] => {
    const was = old.get(key)
    const text = now.get(key)
    if (text === undefined) return was === undefined ? [] : [{key, text: was, mark: 'removed'}]
    if (was === undefined) return [{key, text, mark: 'added'}]
    return [was === text ? {key, text, mark: 'unchanged'} : {key, text, mark: 'modified', was}]
  })
  if (side === 'diff') return all
  return all
    .filter(entry => (side === 'before' ? entry.mark !== 'added' : entry.mark !== 'removed'))
    .map(entry => (side === 'before' && entry.mark === 'modified' ? {...entry, text: entry.was ?? entry.text} : entry))
}

/** Keys of two orders as one: After's, with each key only Before has placed after the one it followed there. */
export function mergeOrder(before: readonly string[], after: readonly string[]): string[] {
  const out = [...new Set(after)]
  const seen = new Set(out)
  let anchor = -1
  for (const key of before) {
    const at = out.indexOf(key)
    if (at >= 0) {
      anchor = at
      continue
    }
    if (seen.has(key)) continue
    out.splice(anchor + 1, 0, key)
    seen.add(key)
    anchor += 1
  }
  return out
}

/** The revision of a row a side draws: its own, else the only one it has (the diff draws After's). */
export function revision<T>(row: {before?: T | undefined; after?: T | undefined}, side: Side): T {
  const item = side === 'before' ? (row.before ?? row.after) : (row.after ?? row.before)
  if (item === undefined) throw new Error('A presented row has neither revision')
  return item
}
