// Regenerates the Python dependency graph fixtures from the uv workspaces beside this script: two revisions of one
// workspace, `python-workspace/v1` and `v2`, are committed to a scratch Git repository, and the python-dependencies
// extractor reads each with the Projections CLI into `python-workspace-<year>.json`, named by the year its packages
// were locked at rather than `-v1` and `-v2`, which the rules comparator's golden corpus would pick up as a pair. From
// v1 to v2 a year of releases is locked (v1 resolves packages published before 2025-03-01, v2 before 2026-11-01), the
// core package adopts pydantic, the API drops httpx's HTTP/2 extra, and the root swaps tomli for structlog.
//
//   node packages/renderers/graph/fixtures/make-python.mjs [path/to/projections] [--lock [index URL]]
//
// Without a path the debug CLI is built with Cargo. `--lock` first relocks both revisions with uv against the index
// (default https://pypi.org/simple), naming https://pypi.org/simple as their registry and dropping the sdist and wheel
// entries, which the extractor doesn't read.
import {execFileSync} from 'node:child_process'
import {cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const workspace = path.resolve(here, '../../../..')
const args = process.argv.slice(2)
const lock = args.indexOf('--lock')
const revisions = {v1: '2025-03-01T00:00:00Z', v2: '2026-11-01T00:00:00Z'}
if (lock >= 0) {
  const index = args[lock + 1] && !args[lock + 1].startsWith('-') ? args.splice(lock + 1, 1)[0] : 'https://pypi.org/simple'
  args.splice(lock, 1)
  for (const [revision, before] of Object.entries(revisions)) {
    const directory = path.join(here, 'python-workspace', revision)
    execFileSync('uv', ['lock', '--index-url', index, '--exclude-newer', before], {cwd: directory, stdio: 'inherit'})
    const file = path.join(directory, 'uv.lock')
    const text = readFileSync(file, 'utf8')
      .replaceAll(`registry = "${index}"`, 'registry = "https://pypi.org/simple"')
      .replace(/^sdist = .*\n/gmu, '')
      .replace(/^wheels = \[\n(?: {4}.*\n)*\]\n/gmu, '')
    writeFileSync(file, text)
  }
}
let cli = args[0] && path.resolve(args[0])
if (!cli) {
  execFileSync('cargo', ['build', '-q', '-p', 'projections-cli'], {
    cwd: workspace,
    stdio: 'inherit',
  })
  cli = path.join(workspace, 'target/debug/projections')
}
const repository = mkdtempSync(path.join(tmpdir(), 'projections-python-fixtures-'))
const git = (...command) =>
  execFileSync('git', ['-c', 'user.name=Fixtures', '-c', 'user.email=fixtures@example.com', ...command], {cwd: repository})
try {
  git('init', '-q')
  const names = Object.keys(revisions)
  for (const revision of names) {
    git('rm', '-rq', '--ignore-unmatch', '.')
    cpSync(path.join(here, 'python-workspace', revision), repository, {
      recursive: true,
    })
    git('add', '-A')
    git('commit', '-qm', revision)
  }
  for (const [position, revision] of names.entries()) {
    const commit = `HEAD~${names.length - 1 - position}`
    const saved = JSON.parse(
      execFileSync(cli, ['show', commit, '-p', 'python-dependencies', '--json'], {cwd: repository, encoding: 'utf8'}),
    )
    writeFileSync(
      path.join(here, `python-workspace-${revisions[revision].slice(0, 4)}.json`),
      `${JSON.stringify(saved.extraction, null, 2)}\n`,
    )
  }
} finally {
  rmSync(repository, {recursive: true, force: true})
}
