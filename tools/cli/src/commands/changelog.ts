// `tools changelog`: checks the changelog fragments in changelog.d/ and previews the release notes they assemble into
// (changelog.d/README.md). `tools version <version>` writes those notes to CHANGELOG.md.
import {Cli, z} from 'incur'
import {changelogProblems, readFragments, sections} from '../lib/changelog.ts'
import {renderSection} from '../lib/changelog-notes.ts'
import type {Problem} from '../lib/problems.ts'
import {isVersion} from '../lib/release.ts'
import {guard, next, settle} from '../outcome.ts'
import {UsageError} from './work/change-set.ts'

export interface ChangelogReport {
  status: 'pass' | 'fail'
  fragments: number
  sections: Record<string, number>
  problems: Problem[]
  notes: string
  next: string[]
}

export function changelogReport(root: string, options: {version?: string | undefined}): ChangelogReport {
  if (options.version !== undefined && !isVersion(options.version)) {
    throw new UsageError(`${options.version} is not a release version`, 'MAJOR.MINOR.PATCH, such as 0.3.2')
  }
  const {fragments} = readFragments(root)
  const problems = changelogProblems(root)
  const counts: Record<string, number> = {}
  for (const {key} of sections) {
    const entries = fragments.filter(fragment => fragment.section === key).flatMap(fragment => fragment.lines)
    const count = key === 'intro' ? entries.length : entries.filter(line => line.startsWith('- ')).length
    if (count) counts[key] = count
  }
  return {
    status: problems.length ? 'fail' : 'pass',
    fragments: fragments.length,
    sections: counts,
    problems,
    notes: fragments.length ? renderSection(fragments, options.version) : '',
    next: problems.length ? ['Fix each fragment as its problem says; changelog.d/README.md has the format'] : [],
  }
}

/** `tools changelog`, as cli.ts registers it. */
export function changelogCommand(root: string) {
  return Cli.command({
    description:
      'The changelog fragments in changelog.d/ (one per pull request, instead of editing CHANGELOG.md): check them and preview the release notes they assemble into',
    hint: `Add changelog.d/<pull request number or slug>.md with front matter "section: <key>" and one-line list items; changelog.d/README.md has the format. Sections: ${sections.map(section => section.key).join(', ')}. \`tools version <version>\` assembles and deletes them. Reads files only.`,
    args: z.object({version: z.string().optional().describe("Preview the notes as this version's, such as 0.3.2 (default: Unreleased)")}),
    examples: [
      {description: 'Check every fragment and preview the next release notes'},
      {args: {version: '0.3.2'}, description: 'Preview them as 0.3.2'},
    ],
    output: z.object({
      status: z.enum(['pass', 'fail']),
      fragments: z.number().describe('Fragments in changelog.d/'),
      sections: z.record(z.string(), z.number()).describe('Entries per section'),
      problems: z.array(z.object({file: z.string().optional(), line: z.number().optional(), message: z.string()})),
      notes: z.string().describe('The CHANGELOG.md section they assemble into'),
      next,
    }),
    run: c => guard(() => settle(changelogReport(root, {version: c.args.version}))),
  })
}
