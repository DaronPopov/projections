// The invariant that a CI job projects only the commit it checked out (AGENTS.md#invariants,
// docs/design/local-execution.md#ci-and-the-base-side), guarded statically over the Action: action.yml's steps and
// every script they run, with what those import. End to end, test/e2e/ runs the Action on a depth-1 checkout of one
// commit with no remote or refs, and checks that it projected that commit alone.
//
// The guard covers the producer, the Action. A consumer, such as an event-triggered workflow that downloads the
// artifacts of separate runs and runs `projections compare` on them (#876), lives outside it and may compare: comparing
// downloaded artifacts is how consumers work. What neither may do is check out, fetch or extract another commit.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const root = fileURLToPath(new URL('../../../../', import.meta.url))

const invariant = `A CI job projects only the commit it checked out, in the job that built, linted and tested it, since a projection can \
depend on that job's build output and environment, and then publishes its extractions as an artifact. Comparing commits \
and integrating with pull requests belong to a separate, event-triggered consumer that only combines artifacts and never \
checks out or extracts another commit. Another commit (the merge base, say) wasn't built or set up by this job, so \
extracting it here could be wrong, or fail for reasons unrelated to the pull request. See \
docs/design/local-execution.md#ci-and-the-base-side and AGENTS.md#invariants. If a match has nothing to do with another \
commit, add it to \`allowed\` in packages/integrations/github-action/test/own-commit.test.mjs with the reason.`

/** What the Action's steps and scripts must not do, each a pattern over one line of code. */
const rules = [
  {
    id: 'git',
    what: 'runs Git, which could fetch, check out or read another commit',
    pattern: /['"\x60]git['"\x60]|(?:^|[\s;&|(\x60'"])git\s+[a-z]/u,
  },
  {
    id: 'checkout',
    what: 'checks out a commit or asks for history (the workflow checks out; the Action reads what is on disk)',
    pattern: /actions\/checkout|fetch-depth|\b(?:checkout|switch|worktree)\b/u,
  },
  {id: 'compare', what: 'compares commits, which is for consumers of the artifact', pattern: /\bcompare\b/iu},
  {
    id: 'other-runs',
    what: "looks up another run or downloads its artifact, so the outcome would depend on more than this job's commit",
    pattern: /download-artifact|\brun\W+download\b|\/actions\/(?:runs|artifacts)\b|--ci\b|--artifact\b/u,
  },
  {
    id: 'revision',
    what: 'names a revision other than the checked-out commit: a range, a relative or symbolic ref, or a flag for another side',
    pattern: /[\w^~}]\.\.\.?[\w$^~{]|\}[\^~]|\b(?:FETCH_|ORIG_|MERGE_)?HEAD\b|--(?:from|to|base|head|parity)\b/u,
  },
  {id: 'merge-base', what: 'reads the merge base', pattern: /merge[-_ ]?base/iu},
  {
    id: 'other-commit',
    what: "reads the event's base, head or before commit, or another commit through the API",
    pattern:
      /\.(?:base|head)\??\.sha\b|subject\.(?:base|head)\b|\b(?:base|head)_ref\b|\bevent\??\.before\b|[?&]ref=|\/git\/commits\/|\/commits\//u,
  },
]

/**
 * Lines that match a rule without touching another commit, by file, a piece of the line and the rules it may match.
 * Keep each reason: an entry that no longer matches fails, so this list only shrinks.
 */
const allowed = [
  {
    file: 'packages/integrations/github-action/src/lib.mjs',
    line: 'const base = pull?.base?.sha',
    rules: ['other-commit'],
    reason: "The event's base commit is recorded in the manifest's subject as metadata, never extracted.",
  },
  {
    file: 'packages/integrations/github-action/src/lib.mjs',
    line: 'const head = pull?.head?.sha',
    rules: ['other-commit'],
    reason: "The event's head commit is recorded in the manifest's subject as metadata, never extracted.",
  },
  {
    file: 'packages/integrations/github-action/src/lib.mjs',
    line: 'base: subject.base, head: subject.head, revision: subject.revision',
    rules: ['other-commit'],
    reason: 'The manifest records the pull request the merge commit came from, so consumers can find the other side.',
  },
  {
    file: 'packages/integrations/github-action/src/lib.mjs',
    line: 'const compare =',
    rules: ['compare'],
    reason: "The summary's advice on comparing, printed for a person, never run.",
  },
  {
    file: 'packages/integrations/github-action/src/lib.mjs',
    line: 'To compare it with the base branch commit it merged into',
    rules: ['git', 'compare', 'other-runs', 'revision'],
    reason: 'Advice the summary prints for a person to run in their own clone, where comparing is a consumer’s job; never run.',
  },
  {
    file: 'packages/integrations/github-action/src/lib.mjs',
    line: 'To compare it with its parent',
    rules: ['compare', 'other-runs', 'revision'],
    reason: 'Advice the summary prints for a person to run in their own clone, where comparing is a consumer’s job; never run.',
  },
  {
    file: 'packages/integrations/github-action/src/lib.mjs',
    line: 'It reuses this run',
    rules: ['compare'],
    reason: 'Prints the advice above.',
  },
  {
    file: 'packages/integrations/github-action/src/snapshot.mjs',
    line: "'show', '--from', document",
    rules: ['revision'],
    reason: "`show --from` draws this run's own saved extraction document; it names a file, not a revision.",
  },
  {
    file: 'packages/integrations/github-action/src/publish.mjs',
    line: '?ref=',
    rules: ['other-commit'],
    reason: 'Reads the snapshots output branch the Action publishes to, to skip unchanged images; nothing is extracted from it.',
  },
  {
    file: 'packages/integrations/github-action/src/publish.mjs',
    line: '/git/commits/',
    rules: ['other-commit'],
    reason: 'Appends a commit to the snapshots output branch the Action publishes to; nothing is extracted from it.',
  },
]

/** Lines of code: whole-line comments are skipped, so prose about the invariant can name what it forbids. */
function codeLines(file, text) {
  const lines = text.split(/\r?\n/u).map((content, index) => ({file, number: index + 1, content}))
  if (file.endsWith('.yml') || file.endsWith('.yaml')) {
    // Only the steps: the inputs' and outputs' descriptions above them are prose for people.
    const start = lines.findIndex(line => /^runs:/u.test(line.content))
    return lines.slice(start).filter(line => !/^\s*#/u.test(line.content))
  }
  return lines.filter(line => !/^\s*(?:\/\/|\/\*|\*)/u.test(line.content))
}

/** Every rule a file's code lines match. */
function findings(file, text) {
  return codeLines(file, text).flatMap(line =>
    rules.filter(rule => rule.pattern.test(line.content)).map(rule => ({...line, rule: rule.id, what: rule.what})),
  )
}

/** The relative modules a script loads: static, re-exported, side-effect and dynamic imports alike. */
function relativeImports(text) {
  return [...text.matchAll(/(?:\bfrom|\bimport)\s*(?:\(\s*)?['"](\.{1,2}\/[^'"]+)['"]/gu)].map(match => match[1])
}

/** action.yml and the scripts its steps run, with every module they import, relative to the repository root. */
function actionFiles() {
  const files = ['action.yml']
  const action = readFileSync(path.join(root, 'action.yml'), 'utf8')
  const queue = [...action.matchAll(/\$GITHUB_ACTION_PATH\/([\w./-]+\.m?js)/gu)].map(match => match[1])
  while (queue.length) {
    const file = path.posix.normalize(queue.shift())
    if (files.includes(file)) continue
    files.push(file)
    const text = readFileSync(path.join(root, file), 'utf8')
    for (const specifier of relativeImports(text)) queue.push(path.posix.join(path.posix.dirname(file), specifier))
  }
  return files
}

test('the guard finds the Action and the scripts it runs', () => {
  const files = actionFiles()
  for (const file of [
    'action.yml',
    'packages/integrations/github-action/src/collect.mjs',
    'packages/integrations/github-action/src/lib.mjs',
  ]) {
    assert.ok(files.includes(file), `${file} is not among ${files.join(', ')}`)
  }
  // A module runs however it is loaded, so every form of import leads the guard to it.
  assert.deepEqual(
    relativeImports(
      [
        "import {a} from './a.mjs'",
        "export {b} from '../b.mjs'",
        "import './c.mjs'",
        "await import('./d.mjs')",
        "await import ( './e.mjs' )",
        "import {spawnSync} from 'node:child_process'",
      ].join('\n'),
    ),
    ['./a.mjs', '../b.mjs', './c.mjs', './d.mjs', './e.mjs'],
  )
})

test('the guard catches what would extract, fetch or compare another commit, and lets the checked-out commit through', () => {
  const caught = (file, text) => findings(file, text).map(finding => finding.rule)
  assert.deepEqual(caught('a.mjs', "spawnSync('git', ['fetch', 'origin', base])"), ['git'])
  assert.deepEqual(caught('a.mjs', "run('git fetch --depth=1 origin main')"), ['git'])
  assert.deepEqual(caught('action.yml', 'runs:\n  steps:\n    - uses: actions/checkout@v6\n      with:\n        fetch-depth: 0'), [
    'checkout',
    'checkout',
  ])
  assert.deepEqual(caught('a.mjs', `const args = ['compare', \`\${base}..\${revision}\`]`), ['compare', 'revision'])
  assert.deepEqual(caught('a.mjs', `['show', '--all', \`\${revision}^1\`]`), ['revision'])
  assert.deepEqual(caught('a.mjs', "['show', '--all', 'HEAD~1']"), ['revision'])
  assert.deepEqual(caught('a.mjs', "['show', '--all', subject.base]"), ['other-commit'])
  assert.deepEqual(caught('a.mjs', 'const before = event?.before'), ['other-commit'])
  assert.deepEqual(caught('action.yml', 'runs:\n    - run: gh run download "$RUN" -n projections'), ['other-runs'])
  assert.deepEqual(caught('action.yml', 'runs:\n    - uses: actions/download-artifact@v5'), ['other-runs'])
  assert.deepEqual(caught('a.mjs', "['show', '--all', subject.revision, '--json', '--in-place', ...extra]"), [])
  assert.deepEqual(caught('a.mjs', '// Comparing is for consumers: projections compare --ci HEAD^..HEAD'), [])
})

test('the Action projects only the commit its job checked out: it never checks out, fetches, extracts or compares another', () => {
  const found = actionFiles().flatMap(file => findings(file, readFileSync(path.join(root, file), 'utf8')))
  const allows = finding => entry =>
    entry.file === finding.file && finding.content.includes(entry.line) && entry.rules.includes(finding.rule)
  const violations = found.filter(finding => !allowed.some(allows(finding)))
  assert.equal(
    violations.length,
    0,
    `${violations.map(({file, number, content, what}) => `${file}:${number}: ${what}\n    ${content.trim()}`).join('\n')}\n\n${invariant}`,
  )
  const stale = allowed.filter(entry => !found.some(finding => allows(finding)(entry)))
  assert.deepEqual(
    stale.map(entry => `${entry.file}: ${entry.line}`),
    [],
    'These exceptions in `allowed` no longer match anything: remove them',
  )
})
