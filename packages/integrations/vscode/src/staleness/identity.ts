import type {BuildOutput, ResultStamp, Staleness, WorkingIdentity} from '../staleness.ts'
import {readsEdits, workingTree} from './edits.ts'

/**
 * The identity rule: each working-tree side's tree and every side's definition digest against the working tree's now
 * (when the edits bear on it: `applies` is the revision whose definition the tab applies now), and the build outputs a side
 * read in place against those on disk now.
 */
export function staleByIdentity(stamp: ResultStamp, identity: WorkingIdentity, applies?: string): Staleness | undefined {
  for (const side of stamp.sides) {
    if (
      readsEdits(stamp, applies) &&
      identity.definitionDigest &&
      side.definitionDigest &&
      side.definitionDigest !== identity.definitionDigest
    ) {
      return {tier: 'extraction', why: 'definition'}
    }
    // Build outputs (`execution.buildOutputs`) aren't in the tree: a side that read them from this checkout is out of
    // date once the declared globs match other files, or the same files hold other bytes.
    if (
      identity.buildOutputs &&
      side.execution?.source === 'local-in-place' &&
      !sameOutputs(side.execution.buildOutputs, identity.buildOutputs)
    ) {
      return {tier: 'extraction', why: 'working tree'}
    }
    if (side.ref !== workingTree) continue
    // Configuration files shape the result outside its scope: a working-tree side that recorded them is out of date
    // once they hold other bytes, though its scope's identity is the same.
    if (identity.configuration && side.configuration && !sameOutputs(side.configuration.files, identity.configuration)) {
      return {tier: 'extraction', why: 'working tree'}
    }
    // A verified scope compares only the scope's objects, so an edit outside it leaves the result current; only when
    // the result was taken over the same scope and its own scope identity is known. Otherwise the whole tree.
    const scoped =
      identity.scopeVerified === true && !!identity.scopedTree && !!side.scopedTree && sameScope(side.execution?.scope, identity.scope)
    if (scoped ? side.scopedTree !== identity.scopedTree : !side.execution?.tree || side.execution.tree !== identity.tree) {
      return {tier: 'extraction', why: 'working tree'}
    }
  }
  return undefined
}

function sameScope(a: unknown, b: unknown): boolean {
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((path, index) => path === b[index])
}

function sameOutputs(a: unknown, b: readonly BuildOutput[]): boolean {
  return (
    Array.isArray(a) &&
    a.length === b.length &&
    a.every((file: Partial<BuildOutput> | null, index) => file?.path === b[index]?.path && file?.sha256 === b[index]?.sha256)
  )
}
