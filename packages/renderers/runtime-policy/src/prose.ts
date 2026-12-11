import {codeSpan, escapeProse, plainProse, type Entity} from '@githubnext/projections-schemas'
import {proseOf, text, type Chip} from './model.js'

/** What a rule does, as prose: its actions in words, or its effect when it has none, and whether monitor mode elides it. */
export function effectProse(entity: Entity | undefined): string {
  if (!entity) return ''
  const data = entity.data ?? {}
  const actions = Array.isArray(data.actions) ? (data.actions as {display?: unknown; action?: unknown}[]) : []
  const listed = actions
    .map(action => proseOf(action.display, text(action.action)))
    .filter(prose => !!prose && plainProse(prose) !== 'Observe')
  const effect = text(data.effect)
  const words: Record<string, string> = {observe: 'Observe', track: 'Track', silent: 'Silent', respond: 'Respond', enforce: 'Enforce'}
  const result = listed.length ? listed.join(', ') : ((effect && words[effect]) ?? 'Unknown effect')
  return data.enforcement === 'elided' ? `${result} (elided in ${codeSpan('monitor')} mode)` : result
}

/** When a rule acts, as prose: each condition, or every call. */
export function conditionLines(entity: Entity | undefined): string[] {
  if (!entity) return []
  const conditions = entity.data?.conditions
  const lines = Array.isArray(conditions)
    ? conditions.map(condition => proseOf((condition as {display?: unknown}).display, undefined)).filter(Boolean)
    : []
  return lines.length ? lines : ['every call']
}

/** How a chip's relationship reads before its subject: `except`, `under`, `launched by`. */
export function chipPrefix(chip: Chip): string {
  if (chip.kind === 'applies-to') return chip.subject.entity.data?.subjectKind === 'workloads' ? '' : 'in'
  const data = chip.data ?? {}
  const parent = data.parent === true
  const operator = text(data.operator) ?? 'In'
  const relation = operator.startsWith('Not') ? 'except' : ''
  const matchWord = () => {
    if (operator.includes('Prefix')) return 'under'
    return operator.includes('Postfix') ? 'ending' : ''
  }
  const match = matchWord()
  return [relation, parent ? 'launched by' : '', parent && match ? `binaries ${match}` : match].filter(Boolean).join(' ')
}

/**
 * A quoted value from a CRD violation (`"Policy_Mode"`) without its quotes; a bare one (`3`) as it is. An empty or
 * blank string keeps its quotes, so the value still shows.
 */
function unquoted(value: string): string {
  if (!value.startsWith('"')) return value
  let inner: string
  try {
    inner = String(JSON.parse(value))
  } catch {
    inner = value.slice(1, -1)
  }
  return inner.trim() ? inner : value
}

/**
 * A CRD violation's message, as the extractor's schema check writes it, with its code as code: the value it found,
 * and the pattern it doesn't match or the values it may be (`"Policy_Mode" doesn't match ^[a-z][a-z-]*$`). Other
 * messages ("must be string, not integer") are words.
 */
function violationProse(message: string): string {
  const [, found, pattern] = /^("(?:[^"\\]|\\.)*"|\S+) doesn't match (.+)$/u.exec(message) ?? []
  if (found !== undefined && pattern !== undefined) return `${codeSpan(unquoted(found))} doesn't match ${codeSpan(pattern)}`
  const [, value, allowed] = /^("(?:[^"\\]|\\.)*"|\S+) is not one of (.+)$/u.exec(message) ?? []
  if (value !== undefined && allowed !== undefined) {
    return `${codeSpan(unquoted(value))} is not one of ${allowed.split(', ').map(codeSpan).join(', ')}`
  }
  return escapeProse(message)
}

/** Warnings that hold for the presented revision, as prose: CRD violations and the extractor's findings. */
export function warnings(entity: Entity): string[] {
  const data = entity.data ?? {}
  const invalid = Array.isArray(data.invalid)
    ? data.invalid
        .filter((line): line is string => typeof line === 'string')
        .map(line => {
          const split = line.indexOf(': ')
          const [path, rest] = split > 0 ? [line.slice(0, split), line.slice(split + 2)] : ['', line]
          return `The repository's CRD rejects this policy: ${path ? `${codeSpan(path)} ` : ''}${violationProse(rest)}`
        })
    : []
  const found = Array.isArray(data.findings)
    ? data.findings.map(finding => proseOf((finding as {message?: unknown}).message, undefined)).filter(Boolean)
    : []
  return [...invalid, ...found]
}

/** A hook's stability in words. */
export const stabilityText: Record<string, string> = {
  stable: 'stable interface',
  syscall: 'system call',
  'kernel-internal': 'kernel internal',
  user: 'user space',
  generated: 'generated at load',
}

export function hookSummary(entity: Entity): {type: string; stability: string | undefined} {
  return {type: text(entity.data?.hookType) ?? 'hook', stability: text(entity.data?.stability)}
}
