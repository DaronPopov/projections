// The release commands: `version` (the release version every shipped manifest carries, and the bump that assembles the
// changelog fragments into its notes) and `changelog` (checks those fragments and previews the notes).
import {Cli, z} from 'incur'
import {changelogCommand} from './commands/changelog.ts'
import {versionReport} from './commands/version.ts'
import {guard, next, settle} from './outcome.ts'

const problem = z.object({file: z.string().optional(), line: z.number().optional(), message: z.string()})

export function releaseCommands(root: string) {
  const version = Cli.command({
    description:
      'The release version every shipped manifest carries (Cargo, the npm workspaces in packages/, their dependencies on each other, both lockfiles): check them, against a release tag with --tag, or set them all',
    hint: 'Everything in packages/ releases at one version; tools/ and examples/ stay private at 0.0.0. Reads files only, so it is cheap; the release workflow runs it with --tag. See docs/maintainers/releasing.md.',
    args: z.object({set: z.string().optional().describe('Set every shipped manifest to this version, such as 0.2.0, then check')}),
    options: z.object({
      tag: z.string().optional().describe('Also fail unless this release tag, such as v0.1.0, names the release version'),
    }),
    examples: [
      {description: 'Check that every shipped manifest agrees'},
      {options: {tag: 'v0.1.0'}, description: 'Check them against a release tag'},
      {args: {set: '0.2.0'}, description: 'Bump every shipped manifest and both lockfiles'},
    ],
    output: z.object({
      status: z.enum(['pass', 'fail']),
      version: z.string().describe("The release version: the Cargo workspace's"),
      tag: z.string().optional(),
      released: z.object({crates: z.number(), workspaces: z.number()}),
      changed: z.array(z.string()).optional().describe('Files the bump changed'),
      problems: z.array(problem),
      next,
    }),
    run: c => guard(() => settle(versionReport(root, {set: c.args.set, tag: c.options.tag}))),
  })
  return {version, changelog: changelogCommand(root)}
}
