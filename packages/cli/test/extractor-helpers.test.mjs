// The extractor helpers agree: each case of packages/schemas/fixtures/extractor-helpers.json runs through the Python
// module, as the runner gives it (on PYTHONPATH), and through @githubnext/projections/extractor, as the runner gives it
// (preloaded into `node`), and both give the expected values, extraction or message.
import assert from 'node:assert/strict'
import {execFileSync, spawnSync} from 'node:child_process'
import {cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {test} from 'node:test'

const path = relative => fileURLToPath(new URL(relative, import.meta.url))
const {cases} = JSON.parse(readFileSync(path('../../schemas/fixtures/extractor-helpers.json'), 'utf8'))
const environment = {PATH: process.env.PATH, ...(process.env.SystemRoot ? {SystemRoot: process.env.SystemRoot} : {})}

const python = ['python3', 'python'].find(
  name => spawnSync(name, ['-c', 'import sys; assert sys.version_info >= (3, 9)'], {env: environment}).status === 0,
)

const helpers = {
  javascript: testCase => [
    process.execPath,
    ['--require', path('../node/register.cjs'), path('extractor-helpers/driver.mjs'), testCase],
    {},
  ],
  python: testCase => [
    python,
    [path('extractor-helpers/driver.py'), testCase],
    {PYTHONPATH: path('../python'), PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf8'},
  ],
}

/** What a helper did with a case: `{value}`, its output, or `{error}`, its message. */
function run(helper, testCase) {
  const [program, argv, variables] = helpers[helper](JSON.stringify(testCase))
  const input = testCase.stdinText ?? JSON.stringify(testCase.stdin)
  const outcome = spawnSync(program, argv, {input, encoding: 'utf8', env: {...environment, ...variables}})
  if (outcome.status === 0) return {value: JSON.parse(outcome.stdout)}
  const error = /^error: (.*)$/mu.exec(outcome.stderr)
  assert.ok(error, `${helper} failed without a message: ${outcome.stderr}`)
  assert.equal(outcome.stdout, '', `${helper} wrote output and failed`)
  return {error: error[1]}
}

// Paths joined on Windows use its separator.
const portable = value => JSON.parse(JSON.stringify(value).replaceAll('\\\\', '/'))

for (const testCase of cases) {
  test(testCase.id, {skip: python ? false : 'no Python 3.9 or later'}, () => {
    const outcomes = Object.fromEntries(Object.keys(helpers).map(helper => [helper, run(helper, testCase)]))
    for (const [helper, outcome] of Object.entries(outcomes)) {
      if ('expected' in testCase) assert.deepEqual(portable(outcome), {value: testCase.expected}, helper)
      else if ('error' in testCase) assert.deepEqual(outcome, {error: testCase.error}, helper)
      else assert.ok(outcome.error?.startsWith(testCase.errorStartsWith), `${helper}: ${JSON.stringify(outcome)}`)
    }
  })
}

// files() lists the revision the way it is given: what Git lists in a checkout, everything in a copy without `.git`.
test('files lists a checkout the way Git does and a copy whole', {skip: python ? false : 'no Python 3.9 or later'}, t => {
  const base = mkdtempSync(join(tmpdir(), 'projections-files-'))
  t.after(() => rmSync(base, {recursive: true, force: true}))
  const checkout = join(base, 'checkout')
  const write = (root, files) => {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(join(root, name, '..'), {recursive: true})
      writeFileSync(join(root, name), text)
    }
  }
  write(checkout, {
    '.gitignore': 'node_modules/\n*.log\n',
    'a.txt': 'a',
    'src/b.js': 'b',
    'gone.txt': 'x',
    'packages/app/package.json': '{}',
  })
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], {
      cwd: checkout,
      env: environment,
    })
  git('init', '-q')
  git('add', '-A')
  git('commit', '-qm', 'one')
  rmSync(join(checkout, 'gone.txt'))
  write(checkout, {'c.txt': 'untracked', 'node_modules/x/index.js': 'installed', 'debug.log': 'ignored'})
  // A materialized copy holds the revision's files and nothing else, without `.git`.
  const copy = join(base, 'copy')
  cpSync(checkout, copy, {recursive: true, filter: source => !/[\\/](?:\.git|node_modules)$|\.log$/u.test(source)})
  const listing = join(base, 'listing')
  writeFileSync(listing, 'src/b.js\0a.txt\0')
  const request = repository => ({
    protocolVersion: 0,
    projection: {id: 'files', definition: {id: 'files'}},
    repository: {revision: {kind: 'working-tree', ref: 'WORKTREE'}, ...repository},
    capabilities: {trusted: true, network: false},
  })
  const listings = [
    [{mode: 'in-place', root: checkout}, ['.gitignore', 'a.txt', 'c.txt', 'packages/app/package.json', 'src/b.js']],
    [{mode: 'workspace', root: checkout, project: 'packages/app'}, ['package.json']],
    // A revision from before the project existed has none of its files.
    [{mode: 'in-place', root: checkout, project: 'packages/later'}, []],
    [{mode: 'materialized', root: copy, project: 'packages/app'}, ['package.json']],
    [{mode: 'in-place', root: checkout, scope: ['src', 'a.txt']}, ['a.txt', 'src/b.js']],
    [{mode: 'materialized', root: copy}, ['.gitignore', 'a.txt', 'c.txt', 'packages/app/package.json', 'src/b.js']],
    // Declared build output joins the listing though Git ignores it, within the project and scope.
    [
      {mode: 'in-place', root: checkout, buildOutputs: ['debug.log']},
      ['.gitignore', 'a.txt', 'c.txt', 'debug.log', 'packages/app/package.json', 'src/b.js'],
    ],
    [{mode: 'in-place', root: checkout, scope: ['src'], buildOutputs: ['debug.log']}, ['src/b.js']],
    // A checkout the runner listed without Git is that listing, wherever it is.
    [{mode: 'in-place', root: copy, files: {file: listing}}, ['a.txt', 'src/b.js']],
  ]
  for (const [repository, files] of listings) {
    for (const helper of Object.keys(helpers)) {
      const outcome = run(helper, {stdin: request(repository), calls: ['files']})
      assert.deepEqual(outcome, {value: {files}}, `${helper} ${JSON.stringify(repository)}`)
    }
  }
})
