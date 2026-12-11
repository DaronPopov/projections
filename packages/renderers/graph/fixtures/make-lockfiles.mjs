// Regenerates the Bundler, Go and Mix dependency graph fixtures from the lockfile built-ins' own test fixtures: each
// project's two revisions are committed to a scratch Git repository, and its extractor reads each with the
// Projections CLI. The fixtures are named by version or year rather than `-v1` and `-v2`, which the rules
// comparator's golden corpus would pick up as a pair.
//
// - `bundler-rails-7.1.3.json` to `bundler-rails-7.1.4.json`: a Rails application's Gemfile.lock as Rails moves from
//   7.1.3.4 to 7.1.4, Devise (from Git) to a new commit, bootsnap leaves and solid_queue arrives with what it needs.
// - `go-cli-2024.json` to `go-cli-2025.json`: a command-line tool's go.mod a year apart, lipgloss across a major
//   version, go-github from /v62 to /v72, most indirect requirements updated.
// - `mix-phoenix-1.7.14.json` to `mix-phoenix-1.7.18.json`: a Phoenix application's mix.exs and mix.lock, LiveView
//   reaching 1.0, a Git dependency's new tag, dns_cluster leaving and Oban arriving.
// - `mix-phoenix-1.7.18.json` to `mix-phoenix-1.7.18-jason-1.4.json`: the same application's mix.exs raising only its
//   requirement on Jason (`~> 1.2` to `~> 1.4`), with the locked version it already had: a change to the requirement
//   alone.
// - `composer-storefront-2024.json` to `composer-storefront-2025.json`: a Composer monorepo whose root installs its
//   `packages/*` from a path repository, locked together: Guzzle, Monolog and their PSR packages move up, PHPUnit
//   crosses a major version, Mockery leaves, a search package arrives with the Meilisearch client, and the
//   application asks for PHP 8.3 and ext-mbstring.
//
//   node packages/renderers/graph/fixtures/make-lockfiles.mjs [path/to/projections]
//
// Without a path the debug CLI is built with Cargo. Lockfiles the extractors' tests keep as `*.fixture` (so GitHub's
// dependency graph doesn't read their old pins) are copied in under their real names.
import {execFileSync} from 'node:child_process'
import {cpSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const workspace = path.resolve(here, '../../../..')
const extractors = path.join(workspace, 'packages/extractors')
const projects = [
  {extractor: 'bundler-dependencies', fixtures: 'rails-app', names: ['bundler-rails-7.1.3', 'bundler-rails-7.1.4']},
  {extractor: 'go-dependencies', fixtures: 'go-cli', names: ['go-cli-2024', 'go-cli-2025']},
  {extractor: 'mix-dependencies', fixtures: 'phoenix-app', names: ['mix-phoenix-1.7.14', 'mix-phoenix-1.7.18']},
  {
    extractor: 'mix-dependencies',
    fixtures: 'phoenix-app',
    revisions: ['v2', 'v2'],
    // A revision's edits to its files: each replaces one text with another.
    edits: [[], [['mix.exs', '{:jason, "~> 1.2"}', '{:jason, "~> 1.4"}']]],
    names: ['mix-phoenix-1.7.18', 'mix-phoenix-1.7.18-jason-1.4'],
  },
  {extractor: 'composer-dependencies', fixtures: 'storefront', names: ['composer-storefront-2024', 'composer-storefront-2025']},
]
let cli = process.argv[2] && path.resolve(process.argv[2])
if (!cli) {
  execFileSync('cargo', ['build', '-q', '-p', 'projections-cli'], {cwd: workspace, stdio: 'inherit'})
  cli = path.join(process.env.CARGO_TARGET_DIR ?? path.join(workspace, 'target'), 'debug/projections')
}
for (const {extractor, fixtures, names, revisions = ['v1', 'v2'], edits = []} of projects) {
  const repository = mkdtempSync(path.join(tmpdir(), 'projections-lockfile-fixtures-'))
  const git = (...command) =>
    execFileSync('git', ['-c', 'user.name=Fixtures', '-c', 'user.email=fixtures@example.com', '-c', 'commit.gpgsign=false', ...command], {cwd: repository})
  try {
    git('init', '-q')
    for (const [index, revision] of revisions.entries()) {
      git('rm', '-rq', '--ignore-unmatch', '.')
      cpSync(path.join(extractors, extractor, 'tests/fixtures', fixtures, revision), repository, {recursive: true})
      for (const [file, from, to] of edits[index] ?? []) {
        const text = readFileSync(path.join(repository, file), 'utf8')
        if (!text.includes(from)) throw new Error(`${fixtures}/${revision}/${file} has no ${from}`)
        writeFileSync(path.join(repository, file), text.replace(from, to))
      }
      // A monorepo's packages keep theirs in their own directories, so every directory is renamed in.
      for (const file of readdirSync(repository, {recursive: true})) {
        if (file.split(path.sep)[0] === '.git') continue
        if (file.endsWith('.fixture')) renameSync(path.join(repository, file), path.join(repository, file.slice(0, -'.fixture'.length)))
        // The go command's own reading of go.mod, which the extractor's tests compare with: not part of the module.
        if (file === 'go.mod.json') rmSync(path.join(repository, file))
      }
      git('add', '-A')
      git('commit', '-qm', `${revision} ${index}`)
    }
    for (const [position, name] of names.entries()) {
      const commit = `HEAD~${names.length - 1 - position}`
      const saved = JSON.parse(execFileSync(cli, ['show', commit, '-p', extractor, '--json'], {cwd: repository, encoding: 'utf8'}))
      writeFileSync(path.join(here, `${name}.json`), `${JSON.stringify(saved.extraction, null, 2)}\n`)
    }
  } finally {
    rmSync(repository, {recursive: true, force: true})
  }
}
