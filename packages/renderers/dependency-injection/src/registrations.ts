// A service's registrations as its card lists them: when a card lists them, and how one revision's registrations are
// matched to the other's.
import type {ChangeStatus} from '@githubnext/projections-schemas'
import {isChanged, statusParts, type StatusPart} from '@githubnext/projections-renderer-kit'
import type {DiRegistration, DiUnit} from './model.js'

/**
 * Whether a service's card lists its registrations, one row each: when either revision registers it more than once.
 * A collection injection (`IEnumerable<T>`, the options pipeline's `IConfigureOptions<T>`) gets every registration, so
 * each is drawn with its own change, and the one a single injection resolves (the last) is marked on its row. A service
 * registered once in both revisions keeps the one-registration card, where a different implementation is a swap.
 */
export function listsRegistrations(...units: readonly (DiUnit | undefined)[]): boolean {
  return units.some(unit => (unit?.entries.length ?? 0) > 1)
}

/** One row of a card that lists registrations: a registration in either revision or both, with its change. */
export interface RegistrationRow {
  /** Unique within the card: the matched registrations' IDs. */
  key: string
  before?: DiRegistration | undefined
  after?: DiRegistration | undefined
  /** The registration a card shows for the row by default: After's, or Before's when After has none. */
  entry: DiRegistration
  /** `added` or `removed` when one revision alone has it; `modified` when its lifetime differs; otherwise `unchanged`. */
  status: ChangeStatus
}

/** What a registration is matched by: its implementation (or, for an alias, the service it forwards to). */
const identity = (entry: DiRegistration) =>
  entry.aliasOf === undefined ? `implementation:${entry.implementationId ?? entry.implementation}` : `alias:${entry.aliasOf}`

/** What a matched row shows of a registration, besides its implementation: a difference makes the row modified. */
const shown = (entry: DiRegistration) => `${entry.lifetime}|${entry.scope ?? ''}|${entry.declaredLifetime ?? ''}`

/**
 * The rows of a service's card, in registration order: one revision's registrations matched to the other's by
 * implementation, in order (the longest common subsequence of the two revisions' implementations), never by position.
 * Extractors number a service's registrations by position (`…:registration:0`, `:1`), so a registration inserted in
 * the middle shifts every later one's ID: matched by position, each of them would read as swapped. Matched by
 * implementation, the inserted one alone is added. A registration left unmatched is added or removed; between two
 * matched rows, the removed come first, then the added. A matched pair is `modified` when its lifetime differs.
 */
export function matchRegistrations(before: readonly DiRegistration[], after: readonly DiRegistration[]): RegistrationRow[] {
  const keysBefore = before.map(identity),
    keysAfter = after.map(identity)
  // The longest common subsequence of before[i..] and after[j..], row by row.
  const width = after.length + 1
  const common = Array.from({length: (before.length + 1) * width}, () => 0)
  const longest = (i: number, j: number) => common[i * width + j] ?? 0
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      common[i * width + j] = keysBefore[i] === keysAfter[j] ? longest(i + 1, j + 1) + 1 : Math.max(longest(i + 1, j), longest(i, j + 1))
    }
  }
  const rows: RegistrationRow[] = []
  // The added of a gap wait for its next match, so its removed come first.
  const pending: DiRegistration[] = []
  const flush = () => {
    for (const entry of pending.splice(0)) rows.push({key: `|${entry.id}`, after: entry, entry, status: 'added'})
  }
  let i = 0,
    j = 0
  while (i < before.length || j < after.length) {
    const a = before[i],
      b = after[j]
    if (a && b && keysBefore[i] === keysAfter[j]) {
      flush()
      rows.push({key: `${a.id}|${b.id}`, before: a, after: b, entry: b, status: shown(a) === shown(b) ? 'unchanged' : 'modified'})
      i++
      j++
    } else if (a && (!b || longest(i + 1, j) >= longest(i, j + 1))) {
      rows.push({key: `${a.id}|`, before: a, entry: a, status: 'removed'})
      i++
    } else if (b) {
      pending.push(b)
      j++
    }
  }
  flush()
  return rows
}

/** The rows a card lists for a unit drawn in one revision only (added or removed whole): its own registrations. */
export function ownRows(unit: DiUnit, side: 'before' | 'after'): RegistrationRow[] {
  return unit.entries.map(entry => ({key: side === 'before' ? `${entry.id}|` : `|${entry.id}`, [side]: entry, entry, status: 'unchanged'}))
}

/** A card's rows: its revisions' registrations matched (`matchRegistrations`), or its own when one revision alone has it. */
export function registrationRows(before: DiUnit | undefined, after: DiUnit | undefined): RegistrationRow[] {
  if (before && after) return matchRegistrations(before.entries, after.entries)
  if (before) return ownRows(before, 'before')
  return after ? ownRows(after, 'after') : []
}

/** What a card that lists registrations says changed in them, in words: "Registration added", "Registrations changed". */
export function registrationWords(rows: readonly RegistrationRow[]): string | undefined {
  const changed = rows.filter(row => row.status !== 'unchanged')
  if (!changed.length) return undefined
  const kinds = new Set(changed.map(row => row.status))
  if (kinds.size > 1) return 'Registrations changed'
  const [status] = kinds
  if (status === 'modified') return changed.length > 1 ? 'Lifetimes changed' : 'Lifetime changed'
  return `${changed.length > 1 ? 'Registrations' : 'Registration'} ${status}`
}

/**
 * What a card says changed in its footer: for a card that lists registrations (`rows`), its rows' changes (see
 * `registrationWords`), or, when it also gained or lost links, that its registrations and dependencies changed; for
 * any other card, or a listing card none of whose rows changed, what `otherwise` says.
 */
export function listingWords(
  rows: readonly RegistrationRow[] | undefined,
  dependencies: readonly unknown[],
  otherwise: () => string | undefined,
): string | undefined {
  const words = rows ? registrationWords(rows) : undefined
  if (!words) return otherwise()
  return dependencies.length ? 'Registrations and dependencies changed' : words
}

/**
 * A changed row's status line, the kit's status words: `Added` or `Removed`, and a row whose lifetime changed says so
 * (`Lifetime changed`), its old and new values shown in its pill. None for an unchanged row.
 */
export function rowStatusParts(status: ChangeStatus): StatusPart[] {
  return statusParts({status}).map(part => (part.status === 'modified' ? {...part, label: 'Lifetime changed'} : part))
}

/** A change as status words describe it: its status, and whether it was renamed. */
export interface RowChange {
  status: ChangeStatus
  renamed?: boolean | undefined
}

/**
 * The implementation's own change on a row whose registration is unchanged: what its comparison row (`changeOf`, by
 * the implementation's row ID) says, such as a rename a comparator declared. None when the registration changed (the
 * row says that) or the implementation didn't.
 */
export function implementationChange(row: RegistrationRow, changeOf: (id: string) => RowChange | undefined): RowChange | undefined {
  if (row.status !== 'unchanged' || !row.before || !row.after) return undefined
  const id = row.after.implementationId
  const change = id === undefined ? undefined : changeOf(id)
  return change && isChanged(change) ? {status: change.status, renamed: change.renamed === true} : undefined
}

/** What a row's status line says: its registration's change (`rowStatusParts`), or else its implementation's own. */
export function rowChangeParts(row: RegistrationRow, implementation: RowChange | undefined): StatusPart[] {
  if (row.status !== 'unchanged') return rowStatusParts(row.status)
  return implementation ? statusParts(implementation) : []
}

/** The name a matched row shows in Before, when it differs from After's (a renamed implementation). */
export const nameBefore = (row: RegistrationRow): string | undefined =>
  row.before && row.after && row.before.implementation !== row.after.implementation ? row.before.implementation : undefined
