import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn, spawnSync} from 'node:child_process'
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {Ajv2020} from 'ajv/dist/2020.js'
import {sha256, splitBatch} from '../src/lib.mjs'
import {projectPath, readBundle} from '../src/renderer-bundle.mjs'
import {unzip} from '../src/zip.mjs'
import {
  baseRuns,
  changeCounts,
  cliCandidates,
  comparisonIndex,
  manifestProblem,
  mergeParents,
  notable,
  planFile,
  producerTag,
  projectionPlan,
  rendererChoice,
} from '../src/pull-request/lib.mjs'
import {checkIndex, comparisonComment, comparisonMarker, imageDirectory} from '../src/pull-request/comment.mjs'
import {fakeGitHub, zip} from './fake-github.mjs'

const root = fileURLToPath(new URL('../../../../', import.meta.url))
const cli = path.join(root, `packages/cli/dist/projections${process.platform === 'win32' ? '.exe' : ''}`)
const validateManifest = new Ajv2020({strict: true, strictTuples: false}).compile(
  JSON.parse(readFileSync(path.join(root, 'packages/schemas/schemas/artifact/v0.json'), 'utf8')),
)
const sha = character => character.repeat(40)
const repository = 'octo-org/delivery'

test('a custom renderer is packaged beside its extraction, listed with each file hash, and the manifest validates', () => {
  const project = mkdtempSync(path.join(tmpdir(), 'projections-bundle-'))
  mkdirSync(path.join(project, 'renderers/flags/dist'), {recursive: true})
  writeFileSync(path.join(project, 'renderers/flags/dist/index.html'), '<!doctype html>')
  writeFileSync(path.join(project, 'renderers/flags/dist/renderer.json'), '{}')
  writeFileSync(path.join(project, 'renderers/flags/dist/other.js'), 'never packaged')
  const extraction = (id, renderer) => ({
    format: 'projections.extraction',
    version: 0,
    projection: {id, title: id},
    provenance: {definition: {id, renderer}},
    extraction: {schema: 'graph/v0', entities: [], relationships: []},
  })
  const batch = {
    format: 'projections.batch',
    version: 0,
    operation: 'show',
    failed: 0,
    results: [
      {id: 'flags', status: 'extracted', extraction: extraction('flags', {bundle: 'renderers/flags/dist'})},
      {id: 'graph', status: 'extracted', extraction: extraction('graph', 'graph')},
      {id: 'unbuilt', status: 'extracted', extraction: extraction('unbuilt', {bundle: 'renderers/unbuilt/dist'})},
      {id: 'escapes', status: 'extracted', extraction: extraction('escapes', {bundle: '../outside'})},
    ],
  }
  const {manifest, files, warnings} = splitBatch(batch, {
    subject: {kind: 'push', ref: 'refs/heads/main', revision: sha('a')},
    repository: {id: 1, owner: 'octo-org', name: 'delivery'},
    run: {id: 2, attempt: 1},
    cli: 'projections 0.4.0',
    trust: false,
    renderers: bundle => readBundle(project, bundle),
  })
  assert.ok(validateManifest(manifest), JSON.stringify(validateManifest.errors))
  const flags = manifest.projections.find(entry => entry.id === 'flags')
  assert.deepEqual(flags.renderer, {
    bundle: 'renderers/flags/dist',
    files: [
      {path: 'renderers/flags/index.html', sha256: sha256(Buffer.from('<!doctype html>'))},
      {path: 'renderers/flags/renderer.json', sha256: sha256(Buffer.from('{}'))},
    ],
  })
  // Only the two bundle files, and only for a custom renderer that was built.
  assert.deepEqual(
    [...files.keys()].filter(file => file.startsWith('renderers/')),
    ['renderers/flags/index.html', 'renderers/flags/renderer.json'],
  )
  for (const id of ['graph', 'unbuilt', 'escapes']) {
    assert.equal(manifest.projections.find(entry => entry.id === id).renderer, undefined, id)
  }
  assert.deepEqual(
    warnings.map(warning => warning.id),
    ['unbuilt', 'escapes'],
  )
  assert.match(warnings[0].message, /build the renderer before this step/u)
  assert.equal(projectPath('a/./b/../c'), 'a/c')
  assert.equal(projectPath('/etc'), undefined)
  // A symbolic link isn't packaged: it could name any file on the runner.
  if (process.platform !== 'win32') {
    mkdirSync(path.join(project, 'linked'))
    symlinkSync('/etc/hostname', path.join(project, 'linked/index.html'))
    writeFileSync(path.join(project, 'linked/renderer.json'), '{}')
    assert.match(readBundle(project, 'linked').reason, /isn't a regular file/u)
  }
})

test('an artifact archive unzips in memory, refusing names that leave it and sizes past the limit', () => {
  const files = [
    ['projections.artifact.json', Buffer.from('{}')],
    ['projections/teams.json', Buffer.from('x'.repeat(1000))],
  ]
  for (const deflate of [false, true]) assert.deepEqual(unzip(zip(files, {deflate}), 10_000), files)
  assert.throws(() => unzip(zip(files), 500), /exceed 500 bytes/u)
  for (const name of ['../escape', '/absolute', 'a/../../b', 'a\\b', 'C:/x']) {
    assert.throws(() => unzip(zip([[name, Buffer.from('x')]]), 100), /unsafe entry name/u, name)
  }
  assert.throws(() => unzip(Buffer.from('not a zip archive at all, not even close'), 100), /Not a ZIP archive/u)
})

test('the comparison joins the base branch run of the commit the merge commit merges into, with the newer CLI', () => {
  const manifest = (producer, subject, run = 5) => ({
    format: 'projections.artifact',
    version: 0,
    producer: {cli: producer},
    repository: {owner: 'octo-org', name: 'delivery'},
    run: {id: run},
    subject,
    projections: [],
  })
  assert.equal(producerTag(manifest('projections 0.4.0')), 'v0.4.0')
  assert.equal(producerTag(manifest('projections 0.5.0-beta.1')), 'v0.5.0-beta.1')
  assert.equal(producerTag(manifest('projections 0.4.0; rm -rf /')), undefined)
  assert.deepEqual(cliCandidates(manifest('projections 0.3.6'), manifest('projections 0.4.0')), {
    tags: ['v0.4.0', 'v0.3.6', undefined],
    skew: true,
  })
  assert.deepEqual(cliCandidates(manifest('projections 0.4.0'), manifest('projections 0.4.0')), {tags: ['v0.4.0', undefined], skew: false})
  assert.deepEqual(cliCandidates(manifest('projections 0.10.0'), manifest('projections 0.9.1')).tags[0], 'v0.10.0')
  assert.deepEqual(cliCandidates(undefined, manifest('projections 1.0.0-rc.1')).tags, ['v1.0.0-rc.1', undefined])

  const pull = {kind: 'pull-request', number: 4, base: sha('a'), head: sha('b'), revision: sha('c')}
  const expected = {kind: 'pull-request', repository, run: 5, head: sha('b')}
  assert.equal(manifestProblem(manifest('projections 0.4.0', pull), expected), undefined)
  assert.match(manifestProblem(manifest('projections 0.4.0', {...pull, head: sha('d')}), expected), /projected head/u)
  assert.match(manifestProblem(manifest('projections 0.4.0', pull, 6), expected), /names run 6/u)
  const push = {kind: 'push', ref: 'refs/heads/main', revision: sha('a')}
  const pushExpected = {kind: 'push', repository, run: 5, revision: sha('a'), ref: 'refs/heads/main'}
  assert.equal(manifestProblem(manifest('projections 0.4.0', push), pushExpected), undefined)
  assert.match(manifestProblem(manifest('projections 0.4.0', {...push, ref: 'refs/heads/feature'}), pushExpected), /not a push run/u)

  assert.equal(mergeParents({parents: [{sha: sha('a')}, {sha: sha('b')}]}, sha('b')), sha('a'))
  assert.equal(mergeParents({parents: [{sha: sha('a')}, {sha: sha('e')}]}, sha('b')), undefined)
  assert.equal(mergeParents({parents: [{sha: sha('a')}]}, sha('b')), undefined)

  const run = (id, extra = {}) => ({
    id,
    event: 'push',
    head_sha: sha('a'),
    head_branch: 'main',
    head_repository: {full_name: repository},
    status: 'completed',
    workflow_id: 7,
    ...extra,
  })
  const runs = [
    run(1, {workflow_id: 8}),
    run(2),
    run(3),
    run(4, {head_repository: {full_name: 'fork/delivery'}}),
    run(5, {event: 'pull_request'}),
    run(6, {head_branch: 'feature'}),
    run(7, {status: 'in_progress'}),
  ]
  assert.deepEqual(
    baseRuns(runs, {revision: sha('a'), branch: 'main', repository, workflowId: 7}).map(value => value.id),
    [3, 2, 1],
  )
})

test("a custom renderer draws with the base branch's bundle unless the pull request leaves it alone or opts in", () => {
  const bundle = (index, renderer) => ({
    renderer: {
      bundle: 'r',
      files: [
        {path: 'renderers/x/index.html', sha256: index},
        {path: 'renderers/x/renderer.json', sha256: renderer},
      ],
    },
  })
  const [same, changed] = [bundle('1', '2'), bundle('1', '3')]
  assert.deepEqual(rendererChoice(false, same, same, false), {source: 'built-in'})
  assert.deepEqual(rendererChoice(true, same, bundle('1', '2'), false), {source: 'base'})
  assert.equal(rendererChoice(true, changed, same, false).source, 'base')
  assert.match(rendererChoice(true, changed, same, false).note, /changes the custom renderer/u)
  assert.equal(rendererChoice(true, changed, same, true).source, 'head')
  assert.equal(rendererChoice(true, changed, {}, false).source, 'built-in')
  assert.match(rendererChoice(true, changed, undefined, false).note, /isn't in the base branch's artifact/u)
  assert.equal(rendererChoice(true, {}, {}, true).source, 'built-in')

  const extracted = {status: 'extracted'}
  assert.deepEqual(projectionPlan(extracted, extracted), {status: 'compare'})
  assert.deepEqual(projectionPlan(undefined, extracted), {status: 'added', notable: true, draw: 'head'})
  assert.deepEqual(projectionPlan(extracted, undefined), {status: 'removed', notable: true})
  assert.deepEqual(projectionPlan(extracted, {status: 'error'}), {status: 'failed', notable: true})
  assert.deepEqual(projectionPlan({status: 'error'}, {status: 'error'}), {status: 'failed', notable: false})
  assert.deepEqual(projectionPlan(extracted, {status: 'not-produced'}), {status: 'not-produced', notable: false})
  assert.deepEqual(projectionPlan({status: 'not-produced'}, extracted), {status: 'unavailable', notable: false})
  assert.deepEqual(changeCounts({comparison: {changes: [{status: 'added'}, {status: 'added'}, {status: 'modified'}]}}), {
    added: 2,
    removed: 0,
    modified: 1,
  })
})

const comparison = (projections, extra = {}) => ({
  format: 'projections.pull-request-comparison',
  version: 0,
  repository,
  number: 4,
  base: {revision: sha('a'), ref: 'main', run: 10, cli: 'v0.4.0'},
  head: {revision: sha('c'), head: sha('b'), run: 11, cli: 'v0.4.0'},
  cli: '0.4.0',
  notes: [],
  projections,
  ...extra,
})
const image = (id, theme) => ({theme, path: `${id}.${theme}.png`, sha256: sha('f').slice(0, 32).repeat(2)})

test('the comment shows each changed projection, theme-aware, with its changes, and escapes repository text', () => {
  const index = checkIndex(
    comparison([
      {
        id: 'teams',
        title: 'Teams <script>@everyone',
        status: 'changed',
        notable: true,
        counts: {added: 2, removed: 1, modified: 0},
        images: [image('teams', 'light'), image('teams', 'dark')],
        text: 'Added entity ``` [team:zeta]',
        notes: ["This pull request changes the custom renderer; it's drawn with the base branch's."],
      },
      {id: 'services', status: 'added', notable: true, images: [image('services', 'light'), image('services', 'dark')]},
      {id: 'stable', status: 'unchanged', notable: false},
      {id: 'tables', status: 'not-produced', notable: false},
    ]),
  )
  const images = {
    'teams.light.png': 'https://github.com/octo-org/delivery/raw/1/pull/4/compare/teams.light.png',
    'teams.dark.png': 'https://github.com/octo-org/delivery/raw/1/pull/4/compare/teams.dark.png',
    'services.light.png': 'https://github.com/octo-org/delivery/raw/1/pull/4/compare/services.light.png',
    'services.dark.png': 'https://github.com/octo-org/delivery/raw/1/pull/4/compare/services.dark.png',
  }
  const body = comparisonComment(index, {images, artifactUrl: 'https://artifact', runUrl: 'https://run'})
  assert.ok(body.startsWith(`${comparisonMarker}\n### Projections\n`))
  assert.match(body, /affects 2 projections: \x60teams\x60, \x60services\x60\./u)
  assert.match(body, /#### Teams &lt;script&gt;@\u2060everyone \(<code>teams<\/code>\)\n\n2 added, 1 removed\./u)
  assert.match(
    body,
    /<picture><source media="\(prefers-color-scheme: dark\)" srcset="https:\/\/github\.com\/octo-org\/delivery\/raw\/1\/pull\/4\/compare\/teams\.dark\.png"><img src="[^"]+teams\.light\.png"/u,
  )
  // The change list is fenced longer than any backticks in it.
  assert.match(body, /\x60\x60\x60\x60text\nAdded entity \x60\x60\x60 \[team:zeta\]\n\x60\x60\x60\x60/u)
  assert.match(body, /> This pull request changes the custom renderer/u)
  assert.match(body, /#### <code>services<\/code>\n\nNew in this pull request\./u)
  assert.match(
    body,
    /<summary>2 other projections<\/summary>[\s\S]*\| \x60stable\x60 \| unchanged \|\n\| \x60tables\x60 \| not produced at the head \|/u,
  )
  assert.match(
    body,
    /Compared \[\x60aaaaaaa\x60\]\(https:\/\/github\.com\/octo-org\/delivery\/commit\/a{40}\) \(\[run\]\([^)]+\/runs\/10\)\)/u,
  )
  assert.doesNotMatch(body, /comparison artifact/u)
  assert.equal(notable(index), true)

  // Images that weren't published: the comment links the artifact instead.
  const linked = comparisonComment(index, {artifactUrl: 'https://artifact'})
  assert.match(linked, /The images are in the \[comparison artifact\]\(https:\/\/artifact\)\./u)
  assert.doesNotMatch(linked, /<picture>/u)
  // Too long: change lists go first, then whole projections, with a note.
  const long = {
    ...index,
    projections: index.projections.map(projection => (projection.text ? {...projection, text: 'x'.repeat(3000)} : projection)),
  }
  const tight = comparisonComment(long, {images, limit: 2600})
  assert.doesNotMatch(tight, /<summary>Changes<\/summary>/u)
  assert.match(tight, /#### <code>services<\/code>/u)
  assert.ok(tight.length < 2600)
  const tighter = comparisonComment(long, {images, limit: 1600})
  assert.match(tighter, /1 more projection didn't fit here/u)
})

test('nothing changed deletes the comment; a base not projected yet says so; skew and invalid indexes', () => {
  assert.equal(notable(comparison([{id: 'stable', status: 'unchanged', notable: false}])), false)
  const missing = comparison([], {base: {revision: sha('a'), ref: 'main', missing: 'no run of the base branch (main) has uploaded one.'}})
  assert.equal(notable(missing), true)
  assert.match(comparisonComment(missing), /can't be compared yet: no run of the base branch \\\(main\\\) has uploaded one\./u)
  const skew = comparisonComment(comparison([], {notes: ['The base was projected with Projections v0.3.6 and the head with v0.4.0.']}))
  assert.match(skew, /> The base was projected with Projections v0\.3\.6/u)
  assert.match(skew, /changes no projection/u)
  assert.throws(() => checkIndex(comparison([{id: '../x', status: 'changed'}])), /projection ID/u)
  assert.throws(
    () => checkIndex(comparison([{id: 'x', status: 'changed', images: [{theme: 'light', path: '../x.png', sha256: sha('f')}]}])),
    /invalid image/u,
  )
  assert.throws(() => checkIndex({...comparison([]), number: 0}), /pull request number/u)
  assert.equal(imageDirectory('projections-snapshots', comparison([]), 'main'), 'pull/4/compare')
  assert.throws(() => imageDirectory('main', comparison([]), 'trunk'), /dedicated branch/u)
  assert.throws(() => imageDirectory('-x', comparison([]), 'main'), /valid branch name/u)
})

/** Runs one of the comparison's scripts with only `env` (and PATH and HOME): its status, output and step outputs. */
function script(name, env) {
  const outputs = path.join(env.RUNNER_TEMP, `${path.basename(name, '.mjs')}-outputs.txt`)
  writeFileSync(outputs, '')
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL(`../src/${name}`, import.meta.url))], {
      env: {PATH: process.env.PATH, HOME: process.env.HOME, GITHUB_OUTPUT: outputs, ...env},
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', data => (stdout += data))
    child.stderr.on('data', data => (stderr += data))
    child.on('error', reject)
    child.on('exit', status =>
      resolve({
        status,
        stdout,
        stderr,
        outputs: Object.fromEntries(
          readFileSync(outputs, 'utf8')
            .trim()
            .split('\n')
            .filter(Boolean)
            .map(line => line.split(/=(.*)/su).slice(0, 2)),
        ),
      }),
    )
  })
}

/** A repository whose pull request changes two projections, one drawn by a custom renderer, and leaves one alone. */
function pullRequestRepository(directory) {
  const repo = path.join(directory, 'repo')
  const git = (...args) => {
    const result = spawnSync('git', args, {cwd: repo, encoding: 'utf8', env: {...process.env, GIT_CONFIG_COUNT: '0'}})
    assert.equal(result.status, 0, result.stderr)
    return result.stdout.trim()
  }
  const write = (file, text) => {
    mkdirSync(path.dirname(path.join(repo, file)), {recursive: true})
    writeFileSync(path.join(repo, file), text)
  }
  mkdirSync(repo, {recursive: true})
  git('init', '-q', '-b', 'main')
  git('config', 'user.email', 'test@example.com')
  git('config', 'user.name', 'Test')
  git('config', 'commit.gpgsign', 'false')
  write(
    '.github/projections/list.mjs',
    `import {readFileSync} from 'node:fs'
import {join} from 'node:path'
const request = JSON.parse(readFileSync(0, 'utf8'))
const file = process.argv[2]
const names = readFileSync(join(request.repository.root, file), 'utf8').split(/\\r?\\n/).filter(Boolean).sort()
const entities = names.map(name => ({id: \`item:\${name}\`, kind: 'item', label: name}))
const relationships = names.slice(1).map((name, index) => ({id: \`next:\${name}\`, kind: 'next', from: \`item:\${names[index]}\`, to: \`item:\${name}\`}))
process.stdout.write(JSON.stringify({protocolVersion: 0, schema: 'graph/v0', entities, relationships}))
`,
  )
  const minimal = path.join(root, 'examples/renderers/minimal/dist')
  const custom = existsSync(path.join(minimal, 'renderer.json'))
  for (const [id, renderer] of [
    ['teams', 'graph'],
    ['stable', 'graph'],
    ...(custom ? [['flows', {bundle: '.github/projections/flows/renderer'}]] : []),
  ]) {
    write(
      `.github/projections/${id}.json`,
      JSON.stringify({
        id,
        title: id[0].toUpperCase() + id.slice(1),
        renderer,
        extractor: {command: ['node', '.github/projections/list.mjs', `${id}.txt`], sources: ['.github/projections/list.mjs']},
        execution: {scope: [`${id}.txt`]},
      }),
    )
  }
  if (custom) cpSync(minimal, path.join(repo, '.github/projections/flows/renderer'), {recursive: true})
  write('teams.txt', 'alpha\nmu\n')
  write('stable.txt', 'one\ntwo\n')
  write('flows.txt', 'checkout\npay\n')
  git('add', '-A')
  git('commit', '-qm', 'Base')
  const base = git('rev-parse', 'HEAD')
  git('switch', '-qc', 'change')
  write('teams.txt', 'alpha\nmu\nzeta\n')
  write('flows.txt', 'checkout\nrefund\n')
  git('commit', '-qam', 'Change')
  const head = git('rev-parse', 'HEAD')
  git('switch', '-q', '--detach', base)
  git('merge', '-q', '--no-ff', '--no-edit', head)
  return {repo, git, base, head, merge: git('rev-parse', 'HEAD'), custom}
}

/** Runs the Action's collect step in `repo` for an event: the artifact directory it wrote. */
function collect(directory, repo, eventName, event, env) {
  const temporary = mkdtempSync(path.join(directory, 'collect-'))
  const eventPath = path.join(temporary, 'event.json')
  writeFileSync(eventPath, JSON.stringify(event))
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('../src/collect.mjs', import.meta.url))], {
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      RUNNER_TEMP: temporary,
      PROJECTIONS_CLI: cli,
      INPUT_TRUST: 'true',
      INPUT_WORKING_DIRECTORY: repo,
      GITHUB_EVENT_NAME: eventName,
      GITHUB_EVENT_PATH: eventPath,
      GITHUB_OUTPUT: path.join(temporary, 'outputs.txt'),
      GITHUB_REPOSITORY: repository,
      GITHUB_REPOSITORY_ID: '42',
      GITHUB_RUN_ATTEMPT: '1',
      PROJECTIONS_CACHE_DIR: path.join(temporary, 'cache'),
      GIT_CONFIG_COUNT: '0',
      ...env,
    },
  })
  assert.equal(result.status, 0, result.stderr + result.stdout)
  return path.join(temporary, 'projections-artifact')
}

test('end to end: the three jobs join a pull request run with its base run, draw what changed and keep one comment', async t => {
  if (!existsSync(cli)) {
    t.skip(`build the CLI (${cli}) to run the comparison end to end`)
    return
  }
  const directory = mkdtempSync(path.join(tmpdir(), 'projections-pull-request-'))
  const {repo, git, base, head, merge, custom} = pullRequestRepository(directory)
  // The two runs, each projecting its own commit: the base branch on push, the pull request's merge commit.
  git('checkout', '-q', base)
  const baseArtifact = collect(directory, repo, 'push', {after: base}, {GITHUB_REF: 'refs/heads/main', GITHUB_RUN_ID: '100'})
  git('checkout', '-q', merge)
  const headArtifact = collect(
    directory,
    repo,
    'pull_request',
    {pull_request: {number: 4, base: {sha: base}, head: {sha: head}}},
    {GITHUB_REF: 'refs/pull/4/merge', GITHUB_SHA: merge, GITHUB_RUN_ID: '200'},
  )
  if (custom) {
    const manifest = JSON.parse(readFileSync(path.join(headArtifact, 'projections.artifact.json'), 'utf8'))
    assert.equal(manifest.projections.find(entry => entry.id === 'flows').renderer.files.length, 2)
  }

  const api = await fakeGitHub(repository)
  t.after(() => api.close())
  const fork = {full_name: repository}
  api.state.runs.push(
    {
      id: 200,
      event: 'pull_request',
      head_sha: head,
      head_branch: 'change',
      head_repository: fork,
      status: 'completed',
      workflow_id: 7,
      artifacts: [{id: 2, name: 'projections', directory: headArtifact}],
    },
    {
      id: 100,
      event: 'push',
      head_sha: base,
      head_branch: 'main',
      head_repository: fork,
      status: 'completed',
      workflow_id: 7,
      artifacts: [{id: 1, name: 'projections', directory: baseArtifact}],
    },
  )
  api.state.commits.set(merge, [base, head])
  api.state.pulls.set(4, {number: 4, head: {sha: head, repo: fork}, base: {ref: 'main', sha: base}})
  const eventPath = path.join(directory, 'workflow-run.json')
  const workflowRun = {
    id: 200,
    event: 'pull_request',
    head_sha: head,
    head_repository: fork,
    repository: {full_name: repository},
    workflow_id: 7,
  }
  writeFileSync(eventPath, JSON.stringify({workflow_run: workflowRun, repository: {default_branch: 'main'}}))
  const github = {
    GITHUB_API_URL: api.url,
    GITHUB_SERVER_URL: 'https://github.com',
    GITHUB_REPOSITORY: repository,
    GITHUB_EVENT_NAME: 'workflow_run',
    GITHUB_EVENT_PATH: eventPath,
    GITHUB_RUN_ID: '300',
  }
  const temporary = name => mkdtempSync(path.join(directory, `${name}-`))

  // resolve: both artifacts, checked and downloaded, and the CLI.
  const resolved = await script('pull-request/resolve.mjs', {
    ...github,
    GH_TOKEN: 'read-token',
    RUNNER_TEMP: temporary('resolve'),
    PROJECTIONS_TEST_CLI: cli,
  })
  assert.equal(resolved.status, 0, resolved.stderr + resolved.stdout)
  assert.equal(resolved.outputs.skip, 'false')
  const plan = JSON.parse(readFileSync(path.join(resolved.outputs.directory, planFile), 'utf8'))
  assert.deepEqual(plan.base, {revision: base, ref: 'main', run: 100, cli: plan.head.cli})
  assert.deepEqual({...plan.head, cli: undefined}, {revision: merge, head, run: 200, cli: undefined})
  // The token went to the API, never to blob storage.
  const blobs = api.state.requests.filter(request => request.path.startsWith('/blobs/'))
  assert.equal(blobs.length, 2)
  assert.ok(blobs.every(request => request.authorization === undefined))
  assert.ok(
    api.state.requests
      .filter(request => request.path.startsWith('/repos/'))
      .every(request => request.authorization === 'Bearer read-token'),
  )

  // render: no token at all.
  const environment = {
    PROJECTIONS_INPUTS: resolved.outputs.directory,
    RUNNER_TEMP: temporary('render'),
    ...(process.env.PROJECTIONS_BROWSER ? {PROJECTIONS_BROWSER: process.env.PROJECTIONS_BROWSER} : {}),
    // Chrome won't start as root with its sandbox: only a container running these tests as root turns it off.
    ...(process.getuid?.() === 0 ? {PROJECTIONS_BROWSER_NO_SANDBOX: '1'} : {}),
  }
  const rendered = await script('pull-request/render.mjs', environment)
  assert.equal(rendered.status, 0, rendered.stderr + rendered.stdout)
  assert.doesNotMatch(rendered.stdout, /^projections .*(?:--trust|--browser-no-sandbox)/mu)
  const index = JSON.parse(readFileSync(path.join(rendered.outputs.directory, comparisonIndex), 'utf8'))
  const byId = Object.fromEntries(index.projections.map(projection => [projection.id, projection]))
  assert.equal(byId.stable.status, 'unchanged')
  assert.equal(byId.teams.status, 'changed')
  assert.deepEqual(byId.teams.counts, {added: 2, removed: 0, modified: 0})
  assert.match(byId.teams.text, /Added entity zeta \[item:zeta\]/u)
  assert.match(byId.teams.text, /^2 changes in 1 step: 2 added\./u)
  if (/No Chrome, Chromium or Microsoft Edge was found/u.test(rendered.stdout) && !process.env.CI) {
    t.skip('no Chrome, Chromium or Edge is installed; set PROJECTIONS_BROWSER to draw the images')
    return
  }
  assert.deepEqual(
    byId.teams.images.map(file => file.path),
    ['teams.light.png', 'teams.dark.png'],
  )
  if (custom) {
    assert.equal(byId.flows.status, 'changed')
    // The pull request leaves the custom renderer alone, so it draws: no note about the built-in standing in.
    assert.equal(byId.flows.notes, undefined, JSON.stringify(byId.flows.notes))
    assert.equal(byId.flows.images.length, 2)
  }
  for (const projection of index.projections) {
    for (const file of projection.images ?? []) {
      const bytes = readFileSync(path.join(rendered.outputs.directory, file.path))
      assert.ok(bytes.subarray(0, 8).equals(Buffer.from('\x89PNG\r\n\x1a\n', 'latin1')))
      assert.equal(sha256(bytes), file.sha256)
    }
  }

  // publish: the images on the snapshots branch, and one comment showing them.
  const publishEnvironment = {
    ...github,
    GH_TOKEN: 'write-token',
    RUNNER_TEMP: temporary('publish'),
    PROJECTIONS_COMPARISON: rendered.outputs.directory,
    PROJECTIONS_ARTIFACT_URL: 'https://github.com/octo-org/delivery/actions/runs/300/artifacts/9',
    INPUT_SNAPSHOTS_BRANCH: 'projections-snapshots',
  }
  const published = await script('pull-request/publish.mjs', publishEnvironment)
  assert.equal(published.status, 0, published.stderr + published.stdout)
  assert.equal(api.state.comments.length, 1)
  const [comment] = api.state.comments
  assert.ok(comment.body.startsWith(comparisonMarker))
  const commit = api.state.refs.get('projections-snapshots')
  assert.ok(api.committed(commit).includes('pull/4/compare/teams.dark.png'))
  assert.match(comment.body, new RegExp(`raw/${commit}/pull/4/compare/teams\\.light\\.png`, 'u'))
  // Again: the same comment is updated, never a second one.
  assert.equal((await script('pull-request/publish.mjs', publishEnvironment)).status, 0)
  assert.equal(api.state.comments.length, 1)

  // The pull request moved on: the older run leaves the comment to the newer one.
  api.state.pulls.set(4, {number: 4, head: {sha: sha('9'), repo: fork}, base: {ref: 'main', sha: base}})
  const stale = await script('pull-request/publish.mjs', publishEnvironment)
  assert.match(stale.stdout, /has moved on/u)
  const staleResolve = await script('pull-request/resolve.mjs', {...github, RUNNER_TEMP: temporary('resolve'), PROJECTIONS_TEST_CLI: cli})
  assert.equal(staleResolve.outputs.skip, 'true')
  api.state.pulls.set(4, {number: 4, head: {sha: head, repo: fork}, base: {ref: 'main', sha: base}})

  // Nothing changed any more: the comment is deleted.
  const unchanged = path.join(directory, 'unchanged')
  cpSync(rendered.outputs.directory, unchanged, {recursive: true})
  writeFileSync(
    path.join(unchanged, comparisonIndex),
    JSON.stringify({...index, projections: index.projections.map(({id}) => ({id, status: 'unchanged', notable: false}))}),
  )
  const deleted = await script('pull-request/publish.mjs', {...publishEnvironment, PROJECTIONS_COMPARISON: unchanged})
  assert.equal(deleted.status, 0, deleted.stderr)
  assert.equal(api.state.comments.length, 0)

  // The base branch's run hasn't projected the base: the comment says so, and nothing is compared.
  api.state.runs.pop()
  const unprojected = await script('pull-request/resolve.mjs', {...github, RUNNER_TEMP: temporary('resolve'), PROJECTIONS_TEST_CLI: cli})
  const unplanned = JSON.parse(readFileSync(path.join(unprojected.outputs.directory, planFile), 'utf8'))
  assert.match(unplanned.base.missing, /no run of the base branch \(main\) has uploaded a projections artifact/u)
  const empty = await script('pull-request/render.mjs', {
    ...environment,
    PROJECTIONS_INPUTS: unprojected.outputs.directory,
    RUNNER_TEMP: temporary('render'),
  })
  assert.equal(empty.status, 0, empty.stderr)
  const missingPublish = await script('pull-request/publish.mjs', {...publishEnvironment, PROJECTIONS_COMPARISON: empty.outputs.directory})
  assert.equal(missingPublish.status, 0, missingPublish.stderr)
  assert.match(api.state.comments[0].body, /can't be compared yet/u)

  // A run whose pull request head is another repository's than the run's is refused.
  api.state.pulls.set(4, {number: 4, head: {sha: head, repo: {full_name: 'someone/else'}}, base: {ref: 'main', sha: base}})
  const mismatched = await script('pull-request/resolve.mjs', {...github, RUNNER_TEMP: temporary('resolve'), PROJECTIONS_TEST_CLI: cli})
  assert.equal(mismatched.outputs.skip, 'true')
  assert.match(mismatched.stdout, /::warning .*isn't the repository run 200 ran for/u)
  rmSync(directory, {recursive: true, force: true})
})
