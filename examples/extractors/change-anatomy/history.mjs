// Runs the change-anatomy extractor on two commits of any local Git repository, without adding a projection to it, and
// writes the two extractions for `projections compare --before-extraction … --after-extraction …`. For trying the
// prototype on real history:
//
//   node --require <projections>/packages/cli/node/register.cjs history.mjs <repository> <base> <head> <output> [subdirectory]
//
// `typescript` is resolved from this workspace, standing in for the examined project's own installation.
import {execFileSync, spawnSync} from 'node:child_process'
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'

const [repository, base, head, output, subdirectory = ''] = process.argv.slice(2)
if (!repository || !base || !head || !output) {
  process.stderr.write('usage: history.mjs <repository> <base> <head> <output directory> [subdirectory]\n')
  process.exit(2)
}
const here = import.meta.dirname
const register = path.join(here, '../../../packages/cli/node/register.cjs')
mkdirSync(output, {recursive: true})
const scratch = mkdtempSync(path.join(tmpdir(), 'change-anatomy-'))
try {
  // A base of `-` is the head's first parent.
  const sides = [
    ['before', base === '-' ? `${head}~1` : base],
    ['after', head],
  ]
  for (const [side, revision] of sides) {
    const tree = path.join(scratch, side)
    execFileSync('git', ['-C', repository, 'worktree', 'add', '--detach', '--quiet', tree, revision], {stdio: 'inherit'})
    try {
      const request = {
        protocolVersion: 0,
        projection: {
          id: 'change-anatomy',
          definition: {id: 'change-anatomy', extractor: {command: ['node', 'extract.mjs']}, renderer: 'change-anatomy'},
        },
        repository: {
          root: tree,
          project: subdirectory,
          checkout: here,
          revision: {kind: 'commit', ref: revision, commit: revision, dirty: false},
        },
        capabilities: {trusted: true, network: false},
      }
      if (!subdirectory) delete request.repository.project
      const result = spawnSync(process.execPath, ['--require', register, path.join(here, 'extract.mjs')], {
        input: JSON.stringify(request),
        encoding: 'utf8',
        maxBuffer: 1 << 30,
      })
      if (result.status !== 0) throw new Error(result.stderr)
      writeFileSync(path.join(output, `${side}.json`), result.stdout)
    } finally {
      execFileSync('git', ['-C', repository, 'worktree', 'remove', '--force', tree])
    }
  }
} finally {
  rmSync(scratch, {recursive: true, force: true})
}
