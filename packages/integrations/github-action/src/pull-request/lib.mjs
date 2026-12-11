// Pure helpers for the pull request comparison (.github/workflows/pull-request.yml): which artifacts it joins, which
// CLI compares them, which renderer draws each projection and whether the pull request changed it (comment.mjs
// writes the comment). It compares saved extractions
// only: CI runs project their own commits, and nothing here extracts or checks out the pull request. No dependencies;
// Node 20 or later.
import {artifactManifest, commitSha} from '../lib.mjs'
import {rendererFiles} from '../renderer-bundle.mjs'

export {artifactManifest}
/** The comparison's index, beside its images in the artifact the render job uploads. */
export const comparisonIndex = 'comparison.json'
/** What the resolve job hands the render job, beside the two artifacts and the CLI. */
export const planFile = 'plan.json'
/** The most bytes of a downloaded artifact, zipped and unzipped: 60 projections' documents, with room to spare. */
export const maxArtifactBytes = 1024 * 1024 * 1024
/** The most projections drawn: the comment shows each one's images, and GitHub limits how many a comment may hold. */
export const maxDrawn = 20
/** The most characters of one projection's change list the comment shows. */
export const maxChangeText = 4000
/** The most bytes of one image the comment shows; a larger one stays in the artifact. */
export const maxImageBytes = 10 * 1024 * 1024
/** The themes each changed projection is drawn in, the comment showing the reader's. */
export const themes = ['light', 'dark']

const releaseVersion = /^projections (\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]{1,50})?$/u

/** The CLI release a manifest's producer ran (`projections 0.4.0`), as a tag (`v0.4.0`); undefined when it isn't one. */
export function producerTag(manifest) {
  const match = releaseVersion.exec(String(manifest?.producer?.cli ?? '').trim())
  return match ? `v${match.slice(1, 4).join('.')}${match[4] ?? ''}` : undefined
}

/** Orders release tags oldest first; a prerelease sorts before its release. */
export function compareTags(a, b) {
  const parse = tag => /^v(\d+)\.(\d+)\.(\d+)(-.+)?$/u.exec(tag)
  const [left, right] = [parse(a), parse(b)]
  for (const index of [1, 2, 3]) {
    const difference = Number(left[index]) - Number(right[index])
    if (difference) return difference
  }
  if (Boolean(left[4]) !== Boolean(right[4])) return left[4] ? -1 : 1
  return (left[4] ?? '').localeCompare(right[4] ?? '')
}

/**
 * The CLI releases to try installing, in order, for comparing the two sides: the newer side's, then the other's, then
 * the latest release (`undefined`). `skew` says the sides came from different releases.
 */
export function cliCandidates(baseManifest, headManifest) {
  const tags = [producerTag(baseManifest), producerTag(headManifest)].filter(Boolean)
  const ordered = [...new Set(tags)].toSorted((a, b) => compareTags(b, a))
  const skew = new Set(tags).size > 1
  return {tags: [...ordered, undefined], skew}
}

/**
 * Why `manifest`, downloaded from a run, isn't the artifact that run should have uploaded: a pull request run's
 * projection of its merge commit (`kind: 'pull-request'`, with `head`), or a push run's of `revision` on `ref`
 * (`kind: 'push'`). Undefined when it is.
 */
export function manifestProblem(manifest, expected) {
  if (manifest?.format !== 'projections.artifact' || manifest.version !== 0) return 'it is not a projections.artifact manifest'
  if (`${manifest.repository?.owner}/${manifest.repository?.name}` !== expected.repository) return `it is not ${expected.repository}'s`
  if (manifest.run?.id !== expected.run) return `it names run ${manifest.run?.id}, not ${expected.run}`
  if (!Array.isArray(manifest.projections)) return 'it lists no projections'
  const subject = manifest.subject
  if (expected.kind === 'pull-request') {
    if (subject?.kind !== 'pull-request' || !Number.isSafeInteger(subject.number) || subject.number < 1) {
      return 'it is not a pull request run'
    }
    if (subject.head !== expected.head) return `it projected head ${String(subject.head).slice(0, 12)}, not ${expected.head.slice(0, 12)}`
    if (!commitSha.test(subject.revision ?? '') || !commitSha.test(subject.base ?? '')) return 'its subject names no merge commit'
    return undefined
  }
  if (subject?.kind !== 'push' || subject.revision !== expected.revision || subject.ref !== expected.ref) {
    return `it is not a push run of ${expected.revision.slice(0, 12)} on ${expected.ref}`
  }
  return undefined
}

/**
 * The runs that may have projected the base commit, best first: completed push runs of `revision` on the base branch
 * in this repository (never a fork's), the pull request's own workflow first, then the newest.
 */
export function baseRuns(runs, {revision, branch, repository, workflowId}) {
  return runs
    .filter(
      run =>
        run.event === 'push' &&
        run.head_sha === revision &&
        run.head_branch === branch &&
        run.head_repository?.full_name === repository &&
        run.status === 'completed',
    )
    .toSorted((a, b) => Number(b.workflow_id === workflowId) - Number(a.workflow_id === workflowId) || b.id - a.id)
}

/** The comparison's base: the base branch commit the merge commit merges into, its first parent; it must merge `head`. */
export function mergeParents(commit, head) {
  const parents = (commit?.parents ?? []).map(parent => parent?.sha)
  if (parents.length !== 2 || parents[1] !== head || !commitSha.test(parents[0] ?? '')) return undefined
  return parents[0]
}

const bundleFile = (renderer, name) => renderer?.files?.find(file => file.path.endsWith(`/${name}`))?.sha256
const sameBundle = (a, b) => rendererFiles.every(name => bundleFile(a, name) !== undefined && bundleFile(a, name) === bundleFile(b, name))

/**
 * Which bundle draws a projection with a custom renderer: the base branch's, which is merged code, by default; the
 * pull request's when it is the same bundle, or when `allowHead` opts in to running the pull request's renderer
 * (sandboxed, in a job with no token). With neither, the CLI draws with the built-in renderer for its schema.
 * @returns {{source: 'built-in' | 'base' | 'head', note?: string}}
 */
export function rendererChoice(drawsCustom, head, base, allowHead) {
  if (!drawsCustom) return {source: 'built-in'}
  if (head?.renderer && sameBundle(head.renderer, base?.renderer)) return {source: 'base'}
  if (head?.renderer && allowHead) return {source: 'head', note: "Drawn with this pull request's custom renderer (head-renderers)."}
  if (base?.renderer) {
    const changed =
      "This pull request changes the custom renderer; it's drawn with the base branch's (set head-renderers to draw with the pull request's)."
    return {source: 'base', ...(head?.renderer ? {note: changed} : {})}
  }
  return {
    source: 'built-in',
    note: head?.renderer
      ? "Its custom renderer isn't in the base branch's artifact, so it's drawn with the built-in renderer for its schema (set head-renderers to draw with the pull request's)."
      : "Its custom renderer wasn't built in either run, so it's drawn with the built-in renderer for its schema.",
  }
}

/**
 * What to do with a projection given its entries in the base and head manifests (either may be missing): `compare`
 * both extractions, draw the head alone (`draw: 'head'`), or only report it. `notable` projections keep the comment.
 */
export function projectionPlan(base, head) {
  if (!head) return {status: 'removed', notable: true}
  if (head.status === 'error') return {status: 'failed', notable: base?.status === 'extracted'}
  if (head.status === 'not-produced') return {status: 'not-produced', notable: false}
  if (!base) return {status: 'added', notable: true, draw: 'head'}
  if (base.status !== 'extracted') return {status: 'unavailable', notable: false}
  return {status: 'compare'}
}

/** How many items a comparison adds, removes and modifies. */
export function changeCounts(comparison) {
  const counts = {added: 0, removed: 0, modified: 0}
  for (const change of comparison?.comparison?.changes ?? []) if (change.status in counts) counts[change.status]++
  return counts
}

/** Whether a comparison failed because the two sides were extracted with different definitions. */
export const redefined = message => /different projection definitions/u.test(message ?? '')

/** Whether the comparison has anything to show: else the sticky comment is deleted. */
export function notable(index) {
  return Boolean(index.base?.missing) || index.projections.some(projection => projection.notable)
}

/** A projection's image in the artifact and on the snapshots branch. */
export const imageName = (id, theme) => `${id}.${theme}.png`
