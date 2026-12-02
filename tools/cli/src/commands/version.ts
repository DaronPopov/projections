// `tools version`: the release version every shipped manifest carries (docs/maintainers/releasing.md). Without a
// version it checks them, against a release tag with --tag; with one it sets them all, assembles the changelog
// fragments into CHANGELOG.md (changelog.d/README.md), then checks.
import {readFragments} from '../lib/changelog.ts'
import {releaseFragments} from '../lib/changelog-notes.ts'
import {isVersion, readRelease, tagVersion, type VersionProblem} from '../lib/release.ts'
import {setReleaseVersion} from '../lib/release-bump.ts'
import {versionProblems} from '../lib/release-check.ts'
import {UsageError} from './work/change-set.ts'

export interface VersionReport {
  status: 'pass' | 'fail'
  version: string
  tag?: string
  released: {crates: number; workspaces: number}
  changed?: string[]
  /** With a version: how many changelog fragments became its notes in CHANGELOG.md. */
  notes?: number
  problems: VersionProblem[]
  next: string[]
}

export function versionReport(root: string, options: {set?: string | undefined; tag?: string | undefined}): VersionReport {
  if (options.tag !== undefined && !tagVersion(options.tag)) throw new UsageError(`${options.tag} is not a release tag such as v0.1.0`)
  if (options.set !== undefined && !isVersion(options.set)) {
    throw new UsageError(`${options.set} is not a release version`, 'MAJOR.MINOR.PATCH, optionally with a prerelease: 0.2.0, 0.2.0-beta.1')
  }
  if (options.set !== undefined) {
    const {problems: fragmentProblems} = readFragments(root)
    if (fragmentProblems.length) {
      const [first] = fragmentProblems
      throw new UsageError(
        `${fragmentProblems.length} changelog fragment problem(s), first ${first?.file ?? ''}${first?.line === undefined ? '' : `:${first.line}`}: ${first?.message ?? ''}`,
        'Fix them (npm run tools -- changelog lists them all), then bump again: nothing was changed',
      )
    }
  }
  const bumped = options.set === undefined ? undefined : setReleaseVersion(root, options.set)
  const notes = options.set === undefined ? [] : releaseFragments(root, options.set)
  const changed = bumped === undefined ? undefined : [...bumped, ...notes]
  const {version, crates, workspaces} = readRelease(root)
  const problems = versionProblems(root, options.tag)
  const next = problems.length
    ? [`npm run tools -- version ${options.tag ? tagVersion(options.tag) : (version ?? '<version>')}  # sets every shipped manifest`]
    : changed?.length !== undefined && changed.length > 0
      ? [
          ...(options.set !== undefined && !notes.length
            ? ['# changelog.d/ had no fragments, so CHANGELOG.md has no notes for this version']
            : ['# Review and edit CHANGELOG.md: write an intro, and check each section reads well']),
          'npm ci',
          'cargo check --workspace --locked',
          'git commit -am "Release <version>"',
        ]
      : []
  return {
    status: problems.length ? 'fail' : 'pass',
    version: version ?? 'none',
    ...(options.tag === undefined ? {} : {tag: options.tag}),
    released: {
      crates: crates.filter(crate => crate.released).length,
      workspaces: workspaces.filter(workspace => workspace.released).length,
    },
    ...(changed === undefined ? {} : {changed}),
    ...(options.set === undefined ? {} : {notes: Math.max(notes.length - 1, 0)}),
    problems,
    next,
  }
}
