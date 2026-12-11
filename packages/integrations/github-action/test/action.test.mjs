import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn, spawnSync} from 'node:child_process'
import {chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {Ajv2020} from 'ajv/dist/2020.js'
import {
  artifactManifest,
  cliArguments,
  commentBody,
  commentMarker,
  eventSubject,
  expectedDigest,
  extractionPresence,
  gitBlobSha,
  githubOutput,
  newestInMajor,
  releaseAsset,
  releaseTag,
  repositoryDirectory,
  sha256,
  snapshotIds,
  snapshotIndex,
  snapshotName,
  snapshotNotes,
  snapshotPlan,
  snapshotTarget,
  splitBatch,
  uploadsSarif,
  summaryMarkdown,
} from '../src/lib.mjs'
import {executableOnPath} from '../src/tools.mjs'

const root = fileURLToPath(new URL('../../../../', import.meta.url))
const cli = path.join(root, `packages/cli/dist/projections${process.platform === 'win32' ? '.exe' : ''}`)
// The built CLI's version: the release version every shipped manifest carries when built from the release's commit,
// else the `<next>-dev.<commit>` a development build reports.
const cliVersion = existsSync(cli)
  ? spawnSync(cli, ['--version'], {encoding: 'utf8'})
      .stdout.trim()
      .replace(/^projections /u, '')
  : JSON.parse(readFileSync(path.join(root, 'packages/cli/package.json'), 'utf8')).version
const schema = JSON.parse(readFileSync(path.join(root, 'packages/schemas/schemas/artifact/v0.json'), 'utf8'))
const validateManifest = new Ajv2020({strict: true, strictTuples: false}).compile(schema)
const validateVerification = new Ajv2020({strict: true, strictTuples: false}).compile(
  JSON.parse(readFileSync(path.join(root, 'packages/schemas/schemas/verification/v0.json'), 'utf8')),
)
// Verification documents the rules evaluator made (packages/comparators/rules/tests/verifications.rs).
const madeVerifications = JSON.parse(readFileSync(path.join(root, 'packages/schemas/fixtures/verifications.json'), 'utf8')).cases
const repeatedSha = character => character.repeat(40)

test('release assets follow GitHub CLI precompiled extension names; tags come from input or the action ref', () => {
  assert.equal(releaseAsset('Linux', 'X64'), 'gh-projections-linux-amd64')
  assert.equal(releaseAsset('macOS', 'ARM64'), 'gh-projections-darwin-arm64')
  assert.equal(releaseAsset('Windows', 'X64'), 'gh-projections-windows-amd64.exe')
  assert.throws(() => releaseAsset('Linux', 'ARM'), /build-from-source/u)
  assert.equal(releaseTag('', 'v0.2.1'), 'v0.2.1')
  assert.equal(releaseTag('', 'main'), undefined)
  assert.equal(releaseTag('latest', 'v0.2.1'), undefined)
  assert.equal(releaseTag('0.3.0', 'v0.2.1'), 'v0.3.0')
  assert.throws(() => releaseTag('v1; rm -rf /', ''), /version must be/u)
  // uses: …@v0 and @v0.1.0; @latest, a branch or a commit SHA install the latest release.
  assert.equal(releaseTag('', 'v0'), 'v0')
  assert.equal(releaseTag('', 'v0.1.0'), 'v0.1.0')
  assert.equal(releaseTag('', 'latest'), undefined)
  assert.equal(releaseTag('', ''), undefined)
  assert.equal(releaseTag(undefined, undefined), undefined)
  assert.equal(releaseTag('', repeatedSha('a')), undefined)
  assert.equal(releaseTag('v0', 'v1.0.0'), 'v0')
  assert.equal(releaseTag('1', ''), 'v1')
  const sums = `${'a'.repeat(64)}  gh-projections-linux-amd64\n${'b'.repeat(64)} *gh-projections-darwin-arm64\n`
  assert.equal(expectedDigest(sums, 'gh-projections-darwin-arm64'), 'b'.repeat(64))
  assert.throws(() => expectedDigest(sums, 'gh-projections-windows-amd64.exe'), /exactly once/u)
  assert.throws(() => expectedDigest(sums + sums, 'gh-projections-linux-amd64'), /exactly once/u)
})

test('a major tag installs its newest stable release, never a prerelease, draft or later major', () => {
  const releases = [
    {tagName: 'v1.0.0', isDraft: false, isPrerelease: false},
    {tagName: 'v0.10.0-beta.1', isDraft: false, isPrerelease: true},
    {tagName: 'v0.9.0', isDraft: true, isPrerelease: false},
    {tagName: 'v0.2.0', isDraft: false, isPrerelease: false},
    {tagName: 'v0.10.1', isDraft: false, isPrerelease: false},
    {tagName: 'v0.10.0', isDraft: false, isPrerelease: false},
    {tagName: 'v0', isDraft: false, isPrerelease: false},
  ]
  assert.equal(newestInMajor(releases, 'v0'), 'v0.10.1')
  assert.equal(newestInMajor(releases, 'v1'), 'v1.0.0')
  assert.throws(() => newestInMajor(releases, 'v2'), /No stable v2\.x\.y release/u)
  assert.throws(() => newestInMajor([{tagName: 'v3.0.0-rc.1', isDraft: false, isPrerelease: true}], 'v3'), /No stable/u)
})

test('a step output with a line break is delimited, so its lines set no other output', () => {
  assert.equal(githubOutput('cli-path', '/tmp/projections', 'EOF_1'), 'cli-path=/tmp/projections\n')
  assert.equal(
    githubOutput('cli-version', 'projections 0.4.0\ncli-path=/evil', 'EOF_1'),
    'cli-version<<EOF_1\nprojections 0.4.0\ncli-path=/evil\nEOF_1\n',
  )
  assert.throws(() => githubOutput('cli-version', 'a\nEOF_1', 'EOF_1'), /its own delimiter/u)
})

test('the install sends its token to github.com only from a job on github.com, decided before any request', async () => {
  const {
    attestationBundles,
    attestationIdentityProblem,
    isRepositoryId,
    isRepositoryName,
    latestTagFromRedirect,
    listedReleases,
    majorFromCheckout,
    predatesBundles,
    releaseDownloadUrl,
    releaseSignerIdentity,
    tokenlessReason,
  } = await import('../src/release.mjs')
  // On github.com (or outside Actions, where neither URL is set) the token is sent, as before.
  assert.equal(tokenlessReason('job-token', 'https://github.com', 'https://api.github.com'), undefined)
  assert.equal(tokenlessReason('job-token', 'https://GitHub.com/', undefined), undefined)
  assert.equal(tokenlessReason('job-token', undefined, undefined), undefined)
  // GitHub Enterprise Cloud with data residency and GitHub Enterprise Server: their tokens never leave their host.
  assert.match(
    tokenlessReason('job-token', 'https://octo-corp.ghe.com', 'https://api.octo-corp.ghe.com'),
    /octo-corp\.ghe\.com, not github\.com/u,
  )
  assert.match(tokenlessReason('job-token', 'https://github.example.com', 'https://github.example.com/api/v3'), /github\.example\.com/u)
  assert.match(tokenlessReason('job-token', 'https://github.com', 'https://api.octo-corp.ghe.com'), /api\.octo-corp\.ghe\.com/u)
  assert.match(tokenlessReason('job-token', 'not a url', undefined), /not a url/u)
  assert.equal(tokenlessReason('', 'https://github.com', 'https://api.github.com'), 'no token was given')
  assert.equal(
    releaseDownloadUrl('githubnext/projections', 'v0.4.0', 'gh-projections-linux-amd64'),
    'https://github.com/githubnext/projections/releases/download/v0.4.0/gh-projections-linux-amd64',
  )
  // releases/latest redirects to the latest release's page, whose tag is pinned; anything else is refused.
  const latest = (status, location) => latestTagFromRedirect('githubnext/projections', status, location)
  assert.equal(latest(302, 'https://github.com/githubnext/projections/releases/tag/v0.4.0'), 'v0.4.0')
  assert.equal(latest(302, 'https://github.com/GitHubNext/Projections/releases/tag/v0.5.0-rc.1'), 'v0.5.0-rc.1')
  assert.throws(() => latest(200, ''), /answered HTTP 200 without redirecting/u)
  assert.throws(
    () => latest(302, 'https://github.com/octo-org/other/releases/tag/v0.4.0'),
    /not to one of githubnext\/projections's releases/u,
  )
  assert.throws(() => latest(302, 'https://evil.example/githubnext/projections/releases/tag/v0.4.0'), /not to one of/u)
  assert.throws(() => latest(302, 'http://github.com/githubnext/projections/releases/tag/v0.4.0'), /not to one of/u)
  assert.throws(() => latest(302, 'https://github.com/githubnext/projections/releases/tag/main'), /not to one of/u)
  assert.equal(isRepositoryName('githubnext/projections'), true)
  assert.equal(isRepositoryName('octo-org/.github'), true)
  for (const name of ['octo-org/.', 'octo-org/..', 'octo-org', 'a/b/c']) assert.equal(isRepositoryName(name), false, name)
  assert.equal(isRepositoryId(1457238537), true)
  for (const id of [null, undefined, '', '42a', '-1', 4.2]) assert.equal(isRepositoryId(id), false, String(id))
  assert.deepEqual(listedReleases([{tag_name: 'v0.4.0', draft: false, prerelease: true}]), [
    {tagName: 'v0.4.0', isDraft: false, isPrerelease: true},
  ])
  const bundle = {mediaType: 'application/vnd.dev.sigstore.bundle.v0.3+json'}
  assert.equal(
    attestationBundles({
      attestations: [{bundle}, {bundle: null}, {bundle}],
    }),
    `${JSON.stringify(bundle)}\n${JSON.stringify(bundle)}\n`,
  )
  assert.throws(() => attestationBundles({attestations: []}), /no attestation bundle/u)
  // Every verified attestation's certificate must name exactly the approved job at this tag, in the expected repository
  // ID, which a renamed or impostor repository lacks. gh up to 2.101.0 matched --signer-workflow as a prefix, so a
  // workflow whose path only begins with release-approval.yml must fail here too.
  const identity = {
    repository: 'githubnext/projections',
    tag: 'v0.5.0',
    repositoryId: '1457238537',
  }
  const signer = 'https://github.com/githubnext/projections/.github/workflows/release-approval.yml@refs/tags/v0.5.0'
  const signed = (certificate = {}) => ({
    verificationResult: {
      signature: {
        certificate: {
          issuer: 'https://token.actions.githubusercontent.com',
          subjectAlternativeName: signer,
          sourceRepositoryRef: 'refs/tags/v0.5.0',
          sourceRepositoryIdentifier: '1457238537',
          ...certificate,
        },
      },
    },
  })
  assert.equal(releaseSignerIdentity('githubnext/projections', 'v0.5.0'), signer)
  assert.equal(attestationIdentityProblem([signed(), signed()], identity), undefined)
  // GitHub compares the owner and name without case; the rest of the identity is exact.
  assert.equal(
    attestationIdentityProblem(
      [
        signed({
          subjectAlternativeName: signer.replace('githubnext/projections', 'GitHubNext/Projections'),
        }),
      ],
      identity,
    ),
    undefined,
  )
  assert.match(
    attestationIdentityProblem([signed(), signed({sourceRepositoryIdentifier: '42'})], identity),
    /repository ID 42, not 1457238537/u,
  )
  assert.match(attestationIdentityProblem([{}], identity), /repository ID \(none\)/u)
  for (const subjectAlternativeName of [
    signer.replace('@', '-impostor.yml@'),
    signer.replace('release-approval.yml', 'release.yml'),
    signer.replace('release-approval.yml', 'Release-Approval.yml'),
    `${signer}-rc.1`,
    signer.replace('v0.5.0', 'v0.4.0'),
    signer.replace('https://github.com/', 'https://octo-corp.ghe.com/'),
    undefined,
  ]) {
    assert.match(
      attestationIdentityProblem([signed({subjectAlternativeName})], identity),
      /an attestation was signed by .*, not https:\/\/github\.com\/githubnext/u,
    )
  }
  assert.match(
    attestationIdentityProblem([signed({sourceRepositoryRef: 'refs/tags/v0.4.0'})], identity),
    /made for refs\/tags\/v0\.4\.0, not refs\/tags\/v0\.5\.0/u,
  )
  assert.match(attestationIdentityProblem([signed({issuer: 'https://evil.example'})], identity), /issued by https:\/\/evil\.example/u)
  assert.match(attestationIdentityProblem([], identity), /no verified attestation/u)
  assert.match(attestationIdentityProblem(null, identity), /no verified attestation/u)
  // Only releases up to v0.4.0, and that release's prereleases, may lack the attached bundle.
  for (const tag of ['v0.1.0', 'v0.3.6', 'v0.4.0-rc.1', 'v0.4.0']) assert.equal(predatesBundles(tag), true, tag)
  for (const tag of ['v0.4.1', 'v0.4.1-rc.1', 'v0.5.0', 'v0.10.0', 'v1.0.0', 'main', 'v0', undefined]) {
    assert.equal(predatesBundles(tag), false, String(tag))
  }
  // @v0 reads the release from the Action's own checkout; anything else asks the releases API, saying why.
  const own = (ref, version, from = 'githubnext/projections') => ({ref, version, repository: from})
  assert.deepEqual(majorFromCheckout('v0', own('v0', '0.4.0'), 'githubnext/projections'), {tag: 'v0.4.0'})
  assert.deepEqual(majorFromCheckout('v0', own('v0', '0.4.0', 'GitHubNext/Projections'), 'githubnext/projections'), {tag: 'v0.4.0'})
  assert.match(
    majorFromCheckout('v0', own('v0', '0.4.0'), 'octo-org/projections-mirror').reason,
    /comes from githubnext\/projections, not octo-org/u,
  )
  assert.match(majorFromCheckout('v0', own('v0', '0.4.0', ''), 'githubnext/projections').reason, /an unknown repository/u)
  assert.match(majorFromCheckout('v0', own('main', '0.4.0'), 'githubnext/projections').reason, /runs from main, not v0/u)
  assert.match(majorFromCheckout('v0', own('v0.3.0', '0.3.0'), 'githubnext/projections').reason, /runs from v0\.3\.0/u)
  assert.match(majorFromCheckout('v0', own('', '0.4.0'), 'githubnext/projections').reason, /an unknown ref/u)
  assert.match(majorFromCheckout('v0', own('v0', undefined), 'githubnext/projections').reason, /\(unreadable\) is not a stable v0\.x\.y/u)
  assert.match(majorFromCheckout('v0', own('v0', '0.5.0-beta.1'), 'githubnext/projections').reason, /not a stable v0\.x\.y/u)
  assert.match(majorFromCheckout('v1', own('v1', '0.4.0'), 'githubnext/projections').reason, /not a stable v1\.x\.y/u)
  assert.match(majorFromCheckout('v1', own('v1', '10.0.0'), 'githubnext/projections').reason, /not a stable v1\.x\.y/u)
})

test('events: a pull request projects the checked-out merge commit, a push its commit; others are refused', () => {
  const event = {pull_request: {number: 7, base: {sha: repeatedSha('a')}, head: {sha: repeatedSha('b')}}}
  // The commit the job checked out (GITHUB_SHA, GitHub's merge commit), and nothing else.
  const projected = eventSubject('pull_request', event, 'refs/pull/7/merge', {sha: repeatedSha('e')})
  assert.deepEqual(projected, {kind: 'pull-request', number: 7, base: repeatedSha('a'), head: repeatedSha('b'), revision: repeatedSha('e')})
  assert.deepEqual(cliArguments(projected, {trust: false, output: 'o'}), [
    'show',
    '--all',
    repeatedSha('e'),
    '--json',
    '--output',
    'o',
    '--in-place',
  ])
  assert.throws(() => eventSubject('pull_request', event, 'refs/pull/7/merge'), /GITHUB_SHA/u)
  assert.deepEqual(cliArguments({kind: 'push', ref: 'refs/heads/main', revision: repeatedSha('d')}, {trust: true, output: 'o'}), [
    'show',
    '--all',
    repeatedSha('d'),
    '--json',
    '--output',
    'o',
    '--trust',
    '--in-place',
  ])
  assert.deepEqual(cliArguments(projected, {trust: false, output: 'o', sarif: 's'}).slice(-3), ['--in-place', '--sarif', 's'])
  assert.deepEqual(eventSubject('push', {after: repeatedSha('d')}, 'refs/heads/main'), {
    kind: 'push',
    ref: 'refs/heads/main',
    revision: repeatedSha('d'),
  })
  assert.throws(() => eventSubject('push', {after: '0'.repeat(40)}, 'refs/heads/main'), /deleted/u)
  assert.throws(() => eventSubject('pull_request_target', {}), /secrets/u)
  assert.throws(
    () => eventSubject('pull_request', {pull_request: {number: 7, base: {sha: 'main'}, head: {sha: repeatedSha('b')}}}),
    /base or head/u,
  )
})

test('a batch splits into one verified document per projection, error items keep bounded diagnostics, and the comment summarizes them', () => {
  const subject = {kind: 'pull-request', number: 7, base: repeatedSha('a'), head: repeatedSha('b'), revision: repeatedSha('e')}
  const extraction = {format: 'projections.extraction', version: 0, projection: {id: 'services', title: 'Services'}}
  const batch = {
    format: 'projections.batch',
    version: 0,
    operation: 'show',
    failed: 2,
    results: [
      {id: 'services', status: 'extracted', extraction, notices: []},
      {
        id: 'flags',
        status: 'error',
        definition: {title: 'Feature flags'},
        diagnostics: [{severity: 'error', code: 'TRUST_REQUIRED', path: '', message: 'x'.repeat(5000)}],
      },
      // Its build outputs aren't on disk: nothing in this job produced them.
      {
        id: 'api-usage',
        status: 'error',
        diagnostics: [
          {
            severity: 'error',
            code: 'BUILD_OUTPUTS_UNAVAILABLE',
            path: '',
            message: 'Build outputs unavailable at eeeeeee: no file matches target/rewrite/**/*.csv',
          },
        ],
      },
    ],
  }
  const options = {
    subject,
    repository: {id: 1, owner: 'octo-org', name: 'delivery'},
    run: {id: 10, attempt: 2},
    cli: 'projections 0.0.0',
    action: 'githubnext/projections@v0',
    trust: false,
  }
  const {manifest, files} = splitBatch(batch, options)
  assert.equal(validateManifest(manifest), true, JSON.stringify(validateManifest.errors))
  assert.deepEqual(manifest.subject, subject)
  assert.deepEqual([...files.keys()].toSorted(), [artifactManifest, 'projections/services.json'])
  assert.equal(manifest.projections[0].sha256, sha256(files.get('projections/services.json')))
  assert.equal(manifest.projections[1].status, 'error')
  assert.equal(manifest.projections[1].title, 'Feature flags')
  assert.equal(manifest.projections[1].diagnostics[0].message.length, 4096)
  assert.equal(manifest.projections[2].status, 'not-produced')
  assert.equal(manifest.projections[0].notices, undefined)
  // A comparison is never what the Action produces.
  assert.throws(() => splitBatch({...batch, operation: 'compare'}, options), /show batch/u)
  assert.throws(() => splitBatch({...batch, results: [{id: '../x', status: 'extracted', extraction}]}, options), /Invalid/u)
  assert.throws(
    () => splitBatch({...batch, results: [{id: 'a', status: 'changed', comparison: {format: 'projections.comparison'}}]}, options),
    /Unknown status changed/u,
  )
  assert.throws(() => splitBatch({...batch, results: [{id: 'a', status: 'extracted'}]}, options), /no extraction document/u)
  assert.throws(
    () => splitBatch({...batch, results: Array.from({length: 61}, (_, index) => ({id: `p${index}`, status: 'error'}))}, options),
    /At most 60/u,
  )
  // An old manifest's comparison subject and statuses aren't this version's.
  assert.equal(
    validateManifest({...manifest, subject: {...subject, revision: undefined, mergeBase: repeatedSha('c'), definition: 'base'}}),
    false,
  )
  const documents = new Map(
    [...files].filter(([file]) => file !== artifactManifest).map(([file, bytes]) => [file.slice(12, -5), JSON.parse(bytes)]),
  )
  const body = commentBody(manifest, documents)
  assert.ok(body.startsWith(commentMarker))
  assert.match(body, /Projected \x60eeeeeee\x60 \(the merge commit of pull request #7\): 1 extracted, 1 failed, 1 not produced\./u)
  assert.match(body, /\| \x60api-usage\x60 \| Not produced \|/u)
  assert.match(body, /<strong>Feature flags<\/strong> \(<code>flags<\/code>\): failed/u)
  assert.match(body, /<strong>api-usage<\/strong> \(<code>api-usage<\/code>\): not produced<\/summary>/u)
  assert.match(body, /- \x60BUILD_OUTPUTS_UNAVAILABLE\x60: Build outputs unavailable/u)
  assert.match(body, /- \x60TRUST_REQUIRED\x60: x{100}/u)
  // How to compare it: CI's extractions of the merge commit and of the base branch commit it merged.
  assert.match(
    body,
    new RegExp(`\x60git fetch origin ${repeatedSha('e')}\x60 and \x60projections compare --ci --all e{12}\\^1\\.\\.e{12}\x60`, 'u'),
  )
  // A hosted view is linked only when one is configured.
  assert.doesNotMatch(body, /https?:\/\//u)
  assert.match(
    commentBody(manifest, documents, {hostedUrl: 'https://projections.example/'}),
    /\[View them on projections\.example\]\(https:\/\/projections\.example\/octo-org\/delivery\/pull\/7\)/u,
  )
  // eslint-disable-next-line no-script-url -- The script URL is the input the test refuses.
  assert.throws(() => commentBody(manifest, documents, {hostedUrl: 'javascript:alert(1)'}), /http\(s\) origin/u)

  // A push says which ref, and compares with the commit's parent.
  const push = {kind: 'push', ref: 'refs/heads/main', revision: repeatedSha('d')}
  const shown = splitBatch({...batch, results: [batch.results[0]]}, {...options, subject: push})
  assert.equal(validateManifest(shown.manifest), true, JSON.stringify(validateManifest.errors))
  const summary = summaryMarkdown(shown.manifest, new Map())
  assert.match(summary, /Projected \x60ddddddd\x60 \(\x60refs\/heads\/main\x60\): 1 extracted\./u)
  assert.match(summary, /\x60projections compare --ci --all d{12}\^\.\.d{12}\x60/u)
})

test('the summary lists each extraction, escapes repository text and fits the limit', () => {
  const entity = (id, label) => ({id, kind: 'service', label})
  const manifest = {
    repository: {owner: 'octo-org', name: 'delivery'},
    subject: {kind: 'pull-request', number: 7, base: repeatedSha('a'), head: repeatedSha('b'), revision: repeatedSha('e')},
    run: {id: 10},
    trust: true,
    projections: [
      {id: 'services', status: 'extracted', path: 'projections/services.json', notices: ['Read by @octocat <img src=x>']},
      {id: 'workflow', status: 'extracted', path: 'projections/workflow.json'},
      {
        id: 'flags',
        status: 'error',
        title: 'Flags *now* [link](https://x.invalid)',
        diagnostics: [{severity: 'error', code: 'RUNNER_ERROR', path: '', message: `@octocat broke ${'x'.repeat(600)}`}],
      },
    ],
  }
  const documents = new Map([
    [
      'services',
      {
        projection: {id: 'services', title: 'Services'},
        provenance: {configuration: {declared: ['rewrite.yml'], files: [{path: 'rewrite.yml', sha256: 'a'.repeat(64)}]}},
        extraction: {
          entities: [entity('orders', 'Orders'), entity('payments', 'Payments'), entity('cache', 'Cache')],
          relationships: [{id: 'orders->payments', kind: 'calls', from: 'orders', to: 'payments'}],
        },
      },
    ],
    // What it describes isn't at this commit.
    [
      'workflow',
      {projection: {id: 'workflow'}, extraction: {entities: [], relationships: [], missingInputs: ['.github/workflows/ci.yml']}},
    ],
  ])
  const text = summaryMarkdown(manifest, documents)
  assert.match(text, /^### Projections\n\nProjected \x60eeeeeee\x60 \(the merge commit of pull request #7\): 2 extracted, 1 failed\./u)
  assert.match(text, /\| \x60services\x60 \| Extracted: 3 entities, 1 relationship \|/u)
  assert.match(text, /\| \x60workflow\x60 \| Extracted: not at this revision \|/u)
  assert.match(text, /\| \x60flags\x60 \| Failed \|/u)
  assert.match(
    text,
    /<details><summary><strong>Services<\/strong> \(<code>services<\/code>\): extracted, 3 entities, 1 relationship<\/summary>/u,
  )
  assert.match(text, /^> Read by @\u2060octocat \\<img src=x\\>$/mu)
  // Its configuration, so a reviewer knows a comparison attributes changes to it.
  assert.match(
    text,
    /^- Configured by \x60rewrite\.yml\x60: when a pull request changes it, a comparison says its changes may come from it rather than from the code\.$/mu,
  )
  assert.doesNotMatch(text, /Configured by[^\n]*workflow/u)
  assert.match(text, /<strong>Flags \*now\* \[link\]\(https:\/\/x\.invalid\)<\/strong> \(<code>flags<\/code>\): failed<\/summary>/u)
  assert.match(text, /- \x60RUNNER_ERROR\x60: @\u2060octocat broke x+/u)
  assert.match(text, /extractors that run repository code were trusted/u)
  assert.doesNotMatch(text, /@octocat/u)
  // Details that don't fit are left out, never cut mid-way.
  const short = summaryMarkdown(manifest, documents, {limit: 1400})
  assert.ok(Buffer.byteLength(short) <= 1400, String(Buffer.byteLength(short)))
  assert.match(short, /The details of 1 projection didn't fit here\./u)
  assert.match(short, /\| \x60flags\x60 \| Failed \|/u)
  // A push links its hosted view by commit.
  const push = summaryMarkdown({...manifest, subject: {kind: 'push', ref: 'refs/heads/main', revision: repeatedSha('d')}}, documents, {
    hostedUrl: 'https://projections.example',
  })
  assert.match(
    push,
    /Projected \x60ddddddd\x60 \(\x60refs\/heads\/main\x60\): 2 extracted, 1 failed\. \[View them on projections\.example\]\(https:\/\/projections\.example\/octo-org\/delivery\/commit\/d{40}\)\./u,
  )
  // A repository that defines no projections is pointed at explore and init.
  const none = summaryMarkdown({...manifest, projections: []}, new Map())
  assert.match(none, /of pull request #7\): no projections defined\./u)
  assert.doesNotMatch(none, /projections compare --ci/u)
  assert.match(none, /with \x60projections explore\x60, or make one with \x60projections init <id>\x60\./u)
})

function git(cwd, ...args) {
  const result = spawnSync('git', args, {cwd, encoding: 'utf8'})
  assert.equal(result.status, 0, result.stderr)
  return result.stdout.trim()
}
function repository() {
  const directory = mkdtempSync(path.join(tmpdir(), 'projections-action-'))
  const repo = path.join(directory, 'repo')
  mkdirSync(path.join(repo, '.github/projections'), {recursive: true})
  git(repo, 'init', '-q', '-b', 'main')
  git(repo, 'config', 'user.email', 'test@example.com')
  git(repo, 'config', 'user.name', 'Test')
  writeFileSync(path.join(repo, 'README.md'), '# Delivery\n')
  writeFileSync(
    path.join(repo, '.github/projections/files.json'),
    JSON.stringify({id: 'files', title: 'Files', extractor: 'repository-map', renderer: 'file-packing'}),
  )
  // A command extractor runs repository code, so without --trust it is a per-projection failure.
  writeFileSync(
    path.join(repo, '.github/projections/flags.json'),
    JSON.stringify({id: 'flags', title: 'Feature flags', extractor: {command: ['python3', 'flags.py']}, renderer: 'graph'}),
  )
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', 'base')
  const base = git(repo, 'rev-parse', 'HEAD')
  git(repo, 'checkout', '-qb', 'feature')
  mkdirSync(path.join(repo, 'src'))
  writeFileSync(path.join(repo, 'src/delivery.ts'), 'export const delivery = true\n')
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', 'head')
  return {directory, repo, base, head: git(repo, 'rev-parse', 'HEAD')}
}
function collect(directory, repo, eventName, event, ref = 'refs/pull/7/merge', extra = {}) {
  const eventPath = path.join(directory, 'event.json')
  const outputs = path.join(directory, 'outputs.txt')
  writeFileSync(eventPath, JSON.stringify(event))
  writeFileSync(outputs, '')
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('../src/collect.mjs', import.meta.url))], {
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      RUNNER_TEMP: directory,
      PROJECTIONS_CLI: cli,
      INPUT_TRUST: 'false',
      INPUT_WORKING_DIRECTORY: repo,
      GITHUB_EVENT_NAME: eventName,
      GITHUB_EVENT_PATH: eventPath,
      GITHUB_REF: ref,
      GITHUB_OUTPUT: outputs,
      GITHUB_STEP_SUMMARY: path.join(directory, 'summary.md'),
      GITHUB_REPOSITORY: 'octo-org/delivery',
      GITHUB_REPOSITORY_ID: '42',
      GITHUB_RUN_ID: '1001',
      GITHUB_RUN_ATTEMPT: '1',
      ACTION_REPOSITORY: 'githubnext/projections',
      ACTION_REF: 'v0',
      PROJECTIONS_CACHE_DIR: path.join(directory, 'cache'),
      ...extra,
    },
  })
  assert.equal(result.status, 0, result.stderr + result.stdout)
  return {
    stdout: result.stdout,
    outputs: Object.fromEntries(
      readFileSync(outputs, 'utf8')
        .trim()
        .split('\n')
        .map(line => line.split(/=(.*)/su).slice(0, 2)),
    ),
  }
}

test('the collect script shows every projection of a pushed commit', () => {
  const {directory, repo, head} = repository()
  const {outputs} = collect(directory, repo, 'push', {after: head}, 'refs/heads/feature')
  const manifest = JSON.parse(readFileSync(outputs.manifest, 'utf8'))
  assert.equal(validateManifest(manifest), true)
  assert.deepEqual(manifest.subject, {kind: 'push', ref: 'refs/heads/feature', revision: head})
  assert.deepEqual(
    manifest.projections.map(value => [value.id, value.status]),
    [
      ['files', 'extracted'],
      ['flags', 'error'],
    ],
  )
  const extraction = JSON.parse(readFileSync(path.join(outputs.directory, manifest.projections[0].path), 'utf8'))
  assert.equal(extraction.provenance.revision.commit, head)
})

test('with sarif, the collect script has the CLI write SARIF for code scanning, except for a fork', () => {
  const {directory, repo, head} = repository()
  const {outputs} = collect(directory, repo, 'push', {after: head}, 'refs/heads/feature', {INPUT_SARIF: 'true'})
  assert.equal(outputs.sarif, path.join(directory, 'projections-run', 'projections.sarif'))
  const log = JSON.parse(readFileSync(outputs.sarif, 'utf8'))
  assert.equal(log.version, '2.1.0')
  assert.equal(log.runs[0].tool.driver.name, 'Projections')
  const fork = {pull_request: {number: 7, base: {sha: head}, head: {sha: head, repo: {full_name: 'fork/delivery'}}}}
  const forked = collect(directory, repo, 'pull_request', fork, 'refs/pull/7/merge', {INPUT_SARIF: 'true', GITHUB_SHA: head})
  assert.equal(forked.outputs.sarif, '')
})

test(
  'with sarif, a CLI that writes the batch but no SARIF fails the step rather than annotating instead',
  {skip: process.platform === 'win32' && 'Stands in for the CLI with a /bin/sh script'},
  () => {
    const {directory, repo, head} = repository()
    const batch = path.join(directory, 'stand-in-batch.json')
    writeFileSync(batch, JSON.stringify({format: 'projections.batch', version: 0, operation: 'show', failed: 0, results: []}))
    const standIn = path.join(directory, 'projections')
    // Copies the batch to --output and ignores --sarif.
    writeFileSync(standIn, `#!/bin/sh\nwhile [ $# -gt 0 ]; do if [ "$1" = --output ]; then cp '${batch}' "$2"; fi; shift; done\n`)
    chmodSync(standIn, 0o755)
    const eventPath = path.join(directory, 'event.json')
    writeFileSync(eventPath, JSON.stringify({after: head}))
    const result = spawnSync(process.execPath, [fileURLToPath(new URL('../src/collect.mjs', import.meta.url))], {
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        RUNNER_TEMP: directory,
        PROJECTIONS_CLI: standIn,
        INPUT_WORKING_DIRECTORY: repo,
        INPUT_SARIF: 'true',
        GITHUB_EVENT_NAME: 'push',
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_REF: 'refs/heads/feature',
        GITHUB_REPOSITORY: 'octo-org/delivery',
      },
    })
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /sarif: true, but the Projections CLI wrote no SARIF/u)
  },
)

// gh stand-ins are /bin/sh scripts; on Windows a process finds only gh.exe, which a script can't stand in for.
const ghStandIn = {skip: process.platform === 'win32' && 'Stands in for gh with a /bin/sh script'}

test('the collect script projects only the merge commit a pull request job checked out, in place with its build output', () => {
  const {directory, repo, base} = repository()
  // A projection that reads what an earlier step of the job built, which Git ignores.
  git(repo, 'checkout', '-q', 'feature')
  writeFileSync(path.join(repo, '.gitignore'), 'build/\n')
  writeFileSync(
    path.join(repo, '.github/projections/flags.json'),
    JSON.stringify({
      id: 'flags',
      extractor: {
        command: [
          process.execPath,
          '-e',
          `const fs = require('fs'), request = JSON.parse(fs.readFileSync(0, 'utf8'))
           const flag = fs.readFileSync(require('path').join(request.repository.checkout, 'build/flag.txt'), 'utf8').trim()
           process.stdout.write(JSON.stringify({protocolVersion: 0, schema: 'graph/v0', entities: [{id: flag, kind: 'flag', label: flag}], relationships: []}))`,
        ],
      },
      renderer: 'graph',
    }),
  )
  // A projection of data tables a recipe step writes, which this job skipped: its build outputs aren't produced.
  writeFileSync(
    path.join(repo, '.github/projections/tables.json'),
    JSON.stringify({
      id: 'tables',
      extractor: {command: [process.execPath, '-e', 'process.exit(9)']},
      renderer: 'graph',
      execution: {buildOutputs: ['build/tables/*.csv']},
    }),
  )
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', 'flags from the build')
  const head = git(repo, 'rev-parse', 'HEAD')
  // GitHub's merge commit (refs/pull/7/merge): the pull request applied to its base, which the job checks out and builds.
  git(repo, 'checkout', '-q', '--detach', base)
  git(repo, 'merge', '-q', '--no-ff', '--no-edit', head)
  const merge = git(repo, 'rev-parse', 'HEAD')
  mkdirSync(path.join(repo, 'build'))
  writeFileSync(path.join(repo, 'build/flag.txt'), 'built-here\n')
  const {outputs, stdout} = collect(
    directory,
    repo,
    'pull_request',
    {pull_request: {number: 7, base: {sha: base}, head: {sha: head}}},
    undefined,
    {
      GITHUB_SHA: merge,
      INPUT_TRUST: 'true',
    },
  )
  const manifest = JSON.parse(readFileSync(outputs.manifest, 'utf8'))
  assert.equal(validateManifest(manifest), true, JSON.stringify(validateManifest.errors))
  assert.deepEqual(manifest.subject, {kind: 'pull-request', number: 7, base, head, revision: merge})
  assert.equal(outputs['pull-request'], '7')
  assert.deepEqual(
    manifest.projections.map(value => [value.id, value.status]),
    [
      ['files', 'extracted'],
      ['flags', 'extracted'],
      ['tables', 'not-produced'],
    ],
  )
  // Not produced is reported, as a warning, and isn't a failure.
  assert.equal(outputs.failed, '0')
  assert.equal(outputs['not-produced'], '1')
  assert.equal(manifest.projections[2].diagnostics[0].code, 'BUILD_OUTPUTS_UNAVAILABLE')
  assert.match(stdout, /::warning title=Projection tables::BUILD_OUTPUTS_UNAVAILABLE: .*build\/tables\/\*\.csv/u)
  const read = id => JSON.parse(readFileSync(path.join(outputs.directory, `projections/${id}.json`), 'utf8'))
  // Only the merge commit: no merge base and no head side.
  for (const id of ['files', 'flags']) {
    assert.equal(read(id).format, 'projections.extraction')
    assert.equal(read(id).provenance.revision.commit, merge)
  }
  assert.match(JSON.stringify(read('files').extraction), /delivery\.ts/u)
  assert.equal(read('flags').provenance.execution.source, 'local-in-place')
  assert.deepEqual(
    read('flags').extraction.entities.map(entity => entity.id),
    ['built-here'],
  )
  const summary = path.join(directory, 'summary.md')
  const written = spawnSync(process.execPath, [fileURLToPath(new URL('../src/summary.mjs', import.meta.url))], {
    encoding: 'utf8',
    env: {PATH: process.env.PATH, PROJECTIONS_MANIFEST: outputs.manifest, GITHUB_STEP_SUMMARY: summary, INPUT_HOSTED_URL: ''},
  })
  assert.equal(written.status, 0, written.stderr)
  const text = readFileSync(summary, 'utf8')
  assert.match(text, /Projected \x60[0-9a-f]{7}\x60 \(the merge commit of pull request #7\): 2 extracted, 1 not produced\./u)
  assert.match(text, /\| \x60tables\x60 \| Not produced \|/u)
})

test('no Git command runs and no other run is looked up: collect projects GITHUB_SHA', ghStandIn, () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'projections-pure-'))
  const bin = path.join(directory, 'bin')
  mkdirSync(bin)
  const log = path.join(directory, 'commands.log')
  writeFileSync(log, '')
  // git and gh fail, and record that something called them.
  for (const name of ['git', 'gh']) {
    writeFileSync(path.join(bin, name), `#!/bin/sh\necho "${name} $*" >> '${log}'\nexit 1\n`)
    chmodSync(path.join(bin, name), 0o755)
  }
  // A stand-in CLI: it records its arguments and writes a one-projection show batch.
  const fakeCli = path.join(bin, 'projections')
  writeFileSync(
    fakeCli,
    `#!${process.execPath}
const fs = require('node:fs')
const args = process.argv.slice(2)
fs.appendFileSync(${JSON.stringify(log)}, 'projections ' + JSON.stringify(args) + '\\n')
if (args[0] === '--version') console.log('projections 0.0.0')
else fs.writeFileSync(args[args.indexOf('--output') + 1], JSON.stringify({format: 'projections.batch', version: 0, operation: 'show', failed: 0,
  results: [{id: 'files', status: 'extracted', extraction: {format: 'projections.extraction'}}]}))
`,
  )
  chmodSync(fakeCli, 0o755)
  // Not even a Git repository: the step reads only what's on disk.
  const checkout = path.join(directory, 'checkout')
  mkdirSync(checkout)
  const event = {pull_request: {number: 7, base: {sha: repeatedSha('a')}, head: {sha: repeatedSha('b')}}}
  const environment = {PATH: `${bin}${path.delimiter}${process.env.PATH}`, PROJECTIONS_CLI: fakeCli, GITHUB_SHA: repeatedSha('e')}
  const commands = () => readFileSync(log, 'utf8').trim().split('\n').filter(Boolean)
  const runScript = (script, extra) => {
    const eventPath = path.join(directory, 'event.json')
    writeFileSync(eventPath, JSON.stringify(event))
    writeFileSync(path.join(directory, 'outputs.txt'), '')
    return spawnSync(process.execPath, [fileURLToPath(new URL(`../src/${script}`, import.meta.url))], {
      encoding: 'utf8',
      env: {
        ...environment,
        RUNNER_TEMP: directory,
        INPUT_WORKING_DIRECTORY: checkout,
        GITHUB_EVENT_NAME: 'pull_request',
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_REF: 'refs/pull/7/merge',
        GITHUB_OUTPUT: path.join(directory, 'outputs.txt'),
        GITHUB_REPOSITORY: 'octo-org/delivery',
        GITHUB_WORKFLOW_REF: 'octo-org/delivery/.github/workflows/ci.yml@refs/pull/7/merge',
        ...extra,
      },
    })
  }

  const {outputs} = collect(directory, checkout, 'pull_request', event, undefined, environment)
  const [run, version] = commands()
  assert.equal(commands().length, 2, commands().join('\n'))
  assert.deepEqual(JSON.parse(run.slice('projections '.length)), [
    '-C',
    checkout,
    'show',
    '--all',
    repeatedSha('e'),
    '--json',
    '--output',
    path.join(directory, 'projections-run', 'batch.json'),
    '--in-place',
  ])
  assert.equal(version, 'projections ["--version"]')
  const manifest = JSON.parse(readFileSync(outputs.manifest, 'utf8'))
  assert.equal(validateManifest(manifest), true, JSON.stringify(validateManifest.errors))
  assert.deepEqual(manifest.subject, {
    kind: 'pull-request',
    number: 7,
    base: repeatedSha('a'),
    head: repeatedSha('b'),
    revision: repeatedSha('e'),
  })

  // A push projects the pushed commit, also without Git.
  writeFileSync(log, '')
  collect(directory, checkout, 'push', {after: repeatedSha('d')}, 'refs/heads/main', environment)
  assert.deepEqual(
    commands().map(line => line.split(' ')[0]),
    ['projections', 'projections'],
  )

  // An input that once asked for a comparison changes nothing.
  writeFileSync(log, '')
  const compared = runScript('collect.mjs', {INPUT_COMPARE: 'true', PROJECTIONS_BASE_ARTIFACT: directory})
  assert.equal(compared.status, 0, compared.stderr)
  assert.deepEqual(
    commands().map(line => line.split(' ')[0]),
    ['projections', 'projections'],
  )
})

/**
 * Runs install.mjs with a fake `gh` on PATH, which logs each call's arguments and the token and host in its environment,
 * and a fake `curl`, the route without a token, which logs each URL (and whether it carried a credential). Both log the
 * directory they run in, and gh its whole environment, to `runs()`. `gh release download` supplies the real CLI as the
 * asset, unless `FAKE_REJECT` names a command (`download`, `list`, `verify`) whose token github.com refuses, or
 * `FAKE_STATUS` an HTTP status it fails with. `gh attestation verify --bundle` exits with `FAKE_BUNDLE_STATUS`, and its
 * certificate names the `FAKE_SIGNER` workflow (release-approval.yml) and `FAKE_REPOSITORY_ID`. gh gets only the
 * environment the install gives it, so it reads its `FAKE_*` settings from a file. `curl` answers from `routes`, or
 * can't resolve the host with `FAKE_UNREACHABLE`.
 */
function installFixture() {
  const directory = mkdtempSync(path.join(tmpdir(), 'projections-install-'))
  const bin = path.join(directory, 'bin')
  mkdirSync(bin)
  const log = path.join(directory, 'gh.log')
  const fetches = path.join(directory, 'fetch.log')
  const runs = path.join(directory, 'runs.log')
  const fakeSettings = path.join(directory, 'fake.env')
  const asset = releaseAsset(process.platform === 'darwin' ? 'macOS' : 'Linux', process.arch === 'arm64' ? 'ARM64' : 'X64')
  const cliDirectory = path.join(directory, 'projections-cli')
  writeFileSync(
    path.join(bin, 'gh'),
    `#!/bin/sh
. "${fakeSettings}"
echo "$@ | token=[$GH_TOKEN$GITHUB_TOKEN$GH_ENTERPRISE_TOKEN$GITHUB_ENTERPRISE_TOKEN] host=[$GH_HOST]" >> "${log}"
{ echo "gh cwd=$(pwd -P) config-entries=$(ls -A "$GH_CONFIG_DIR" | wc -l | tr -d ' ')"; env; echo '---'; } >> "${runs}"
case " $* " in *" --bundle "*)
  previous=; for arg in "$@"; do case "$previous" in --repo) repo=$arg;; --source-ref) ref=$arg;; esac; previous=$arg; done
  signer="https://github.com/$repo/.github/workflows/\${FAKE_SIGNER:-release-approval.yml}@$ref"
  [ "\${FAKE_BUNDLE_STATUS:-0}" = 0 ] && echo '[{"verificationResult":{"signature":{"certificate":{"issuer":"https://token.actions.githubusercontent.com","subjectAlternativeName":"'"$signer"'","sourceRepositoryRef":"'"$ref"'","sourceRepositoryIdentifier":"'"\${FAKE_REPOSITORY_ID:-1457238537}"'"}}}}]'
  exit "\${FAKE_BUNDLE_STATUS:-0}";;
esac
command="$2"; [ "$1" = attestation ] && command=verify
case " $FAKE_REJECT " in *" $command "*) echo "HTTP 401: Bad credentials (https://api.github.com/repos/githubnext/projections)" >&2; exit 1;; esac
if [ -n "$FAKE_STATUS" ]; then echo "HTTP $FAKE_STATUS: Not Found (https://api.github.com/repos/githubnext/projections)" >&2; exit 1; fi
if [ "$2" = list ]; then echo '[{"tagName":"v0.1.0","isDraft":false,"isPrerelease":false}]'; fi
if [ "$2" = download ]; then
  while [ $# -gt 0 ]; do [ "$1" = --dir ] && dir="$2"; shift; done
  cp "${cli}" "$dir/${asset}"
  if [ -n "$FAKE_SUM" ]; then echo "$FAKE_SUM  ${asset}" > "$dir/${asset}.sha256"; else (cd "$dir" && shasum -a 256 ${asset} > ${asset}.sha256); fi
fi
`,
  )
  chmodSync(path.join(bin, 'gh'), 0o755)
  writeFileSync(
    path.join(bin, 'curl'),
    `#!${process.execPath}
const {appendFileSync, readFileSync, writeFileSync} = require('node:fs')
const args = process.argv.slice(2)
const url = args.at(-1)
// Without --disable first, curl reads the runner's .curlrc, which can add credentials of its own.
const authorized = args[0] !== '--disable' || args.some((arg, index) => (args[index - 1] === '--header' && /^authorization:/iu.test(arg)) || ['--user', '--netrc', '--oauth2-bearer'].includes(arg))
appendFileSync(${JSON.stringify(fetches)}, (authorized ? 'authorized ' : '') + url + '\\n')
appendFileSync(${JSON.stringify(runs)}, 'curl cwd=' + process.cwd() + '\\n---\\n')
if (process.env.FAKE_UNREACHABLE) {
  process.stderr.write('curl: (6) Could not resolve host: github.com\\n')
  process.exit(6)
}
const route = JSON.parse(process.env.FAKE_ROUTES ?? '{}')[url]
const output = args[args.indexOf('--output') + 1]
writeFileSync(output, route ? (route.file ? readFileSync(route.file) : JSON.stringify(route.json)) : 'Not Found')
process.stdout.write(String(route ? (route.status ?? 200) : 404) + (route?.redirect ? ' ' + route.redirect : ''))
`,
  )
  chmodSync(path.join(bin, 'curl'), 0o755)
  const digest = sha256(readFileSync(cli))
  const sums = path.join(directory, 'sums')
  writeFileSync(sums, `${digest}  ${asset}\n`)
  const bundle = {mediaType: 'application/vnd.dev.sigstore.bundle.v0.3+json'}
  const attestations = `https://api.github.com/repos/githubnext/projections/attestations/sha256:${digest}?per_page=100`
  const routes = tag => ({
    'https://github.com/githubnext/projections/releases/latest': {
      status: 302,
      redirect: `https://github.com/githubnext/projections/releases/tag/${tag}`,
      json: '',
    },
    [`https://github.com/githubnext/projections/releases/download/${tag}/${asset}`]: {file: cli},
    [`https://github.com/githubnext/projections/releases/download/${tag}/${asset}.sha256`]: {file: sums},
    'https://api.github.com/repos/githubnext/projections/releases?per_page=100&page=1': {
      json: [
        {tag_name: 'v1.0.0', draft: false, prerelease: false},
        {tag_name: 'v0.2.0', draft: false, prerelease: false},
        {tag_name: 'v0.3.0-rc.1', draft: false, prerelease: true},
      ],
    },
    [`https://github.com/githubnext/projections/releases/download/${tag}/${asset}.sigstore.json`]: {json: bundle},
    [attestations]: {json: {attestations: [{bundle}]}},
  })
  // The Action's own checkout, at v0.2.0: what @v0 installs without asking the releases API.
  const actionPath = path.join(directory, 'action')
  mkdirSync(path.join(actionPath, 'packages/integrations/github-action'), {recursive: true})
  writeFileSync(path.join(actionPath, 'packages/integrations/github-action/package.json'), JSON.stringify({version: '0.2.0'}))
  const read = file => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean) : [])
  const quoted = value => `'${String(value).replaceAll("'", `'\\''`)}'`
  return {
    actionPath,
    asset,
    attestations,
    directory,
    file: path.join(cliDirectory, asset),
    calls: () => read(log),
    fetched: () => read(fetches),
    // Each gh or curl run: what ran, the directory it ran in and, for gh, its environment.
    runs: () =>
      (existsSync(runs) ? readFileSync(runs, 'utf8') : '')
        .split('---\n')
        .filter(Boolean)
        .map(entry => {
          const [heading, ...variables] = entry.trim().split('\n')
          const [, command, cwd, entries] = /^(\w+) cwd=(\S+)(?: config-entries=(\d+))?$/u.exec(heading)
          const env = Object.fromEntries(variables.map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
          return {
            command,
            cwd,
            configEntries: entries && Number(entries),
            env,
          }
        }),
    outputs: () => (existsSync(path.join(directory, 'outputs')) ? readFileSync(path.join(directory, 'outputs'), 'utf8') : ''),
    routes,
    install: (extra, tag = 'v0.1.0', {cwd} = {}) => {
      for (const file of [log, fetches, runs, path.join(directory, 'outputs')]) writeFileSync(file, '')
      const env = {
        PATH: `${bin}:${process.env.PATH}`,
        RUNNER_TEMP: directory,
        RUNNER_OS: process.platform === 'darwin' ? 'macOS' : 'Linux',
        RUNNER_ARCH: process.arch === 'arm64' ? 'ARM64' : 'X64',
        ACTION_REF: 'v0.1.0',
        ACTION_REPOSITORY: 'githubnext/projections',
        GITHUB_OUTPUT: path.join(directory, 'outputs'),
        GITHUB_SERVER_URL: 'https://github.com',
        GH_TOKEN: 'job-token',
        FAKE_ROUTES: JSON.stringify(routes(tag)),
        ...extra,
      }
      const settings = Object.entries(env).filter(([name]) => name.startsWith('FAKE_'))
      writeFileSync(fakeSettings, settings.map(([name, value]) => `${name}=${quoted(value)}\n`).join(''))
      return spawnSync(process.execPath, [fileURLToPath(new URL('../src/install.mjs', import.meta.url))], {encoding: 'utf8', cwd, env})
    },
    cliDirectory,
  }
}

test('install verifies the release checksum before the attestation and refuses a mismatch', ghStandIn, () => {
  const fixture = installFixture()
  const {asset, cliDirectory} = fixture
  const installed = fixture.install({})
  assert.equal(installed.status, 0, installed.stderr)
  assert.ok(fixture.outputs().includes(`cli-version=projections ${cliVersion}\n`))
  assert.deepEqual(fixture.calls(), [
    `release download v0.1.0 --repo githubnext/projections --pattern ${asset} --pattern ${asset}.sha256 --dir ${cliDirectory} --clobber | token=[job-token] host=[github.com]`,
    `attestation verify ${fixture.file} --repo githubnext/projections | token=[job-token] host=[github.com]`,
  ])
  // The job's github.com token goes only to github.com, whatever GH_HOST the workflow set.
  const elsewhere = fixture.install({GH_HOST: 'octo-corp.ghe.com'})
  assert.equal(elsewhere.status, 0, elsewhere.stderr)
  assert.ok(
    fixture.calls().every(call => call.endsWith('host=[github.com]')),
    fixture.calls().join('\n'),
  )
  // latest, with a token, is gh's to resolve, as before.
  const latest = fixture.install({INPUT_VERSION: 'latest'})
  assert.equal(latest.status, 0, latest.stderr)
  assert.match(fixture.calls()[0], /^release download --repo /u)
  // With a token on github.com, nothing is fetched without it.
  assert.deepEqual(fixture.fetched(), [])
  // @v0 installs the Action's own version without listing releases.
  const major = fixture.install({ACTION_REF: 'v0', GITHUB_ACTION_PATH: fixture.actionPath})
  assert.equal(major.status, 0, major.stderr)
  assert.match(major.stdout, /v0 is v0\.2\.0, the Action's own version/u)
  assert.match(fixture.calls()[0], /^release download v0\.2\.0 /u)
  assert.equal(fixture.calls().length, 2)
  const mismatch = fixture.install({FAKE_SUM: '0'.repeat(64)})
  assert.notEqual(mismatch.status, 0)
  assert.match(mismatch.stderr, /\.sha256 lists 0{64}/u)
  assert.doesNotMatch(fixture.calls().join('\n'), /attestation/u)
  // On github.com a refused token fails the install as before: a status code is no reason to drop the token and retry.
  for (const extra of [{FAKE_REJECT: 'download'}, {FAKE_REJECT: 'verify'}, {FAKE_STATUS: '404'}]) {
    const failed = fixture.install(extra)
    assert.notEqual(failed.status, 0, JSON.stringify(extra))
    assert.match(failed.stderr, /gh (?:release|attestation) failed with exit status 1/u)
    assert.deepEqual(fixture.fetched(), [])
    assert.doesNotMatch(fixture.outputs(), /cli-path/u)
  }
})

test('a job on another GitHub host installs a verified release without sending its token to github.com', ghStandIn, () => {
  const fixture = installFixture()
  const {asset, attestations, cliDirectory, file} = fixture
  // Pinned to the approved job's workflow and the installed tag's release, beyond the repository's name.
  const verify = (bundle, tag = 'v0.1.0') =>
    `attestation verify ${file} --repo githubnext/projections --signer-workflow githubnext/projections/.github/workflows/release-approval.yml --source-ref refs/tags/${tag} --bundle ${bundle} --format json | token=[] host=[github.com]`
  const bundled = verify(path.join(cliDirectory, `${asset}.sigstore.json`))
  const enterprise = {
    GITHUB_SERVER_URL: 'https://octo-corp.ghe.com',
    GITHUB_API_URL: 'https://api.octo-corp.ghe.com',
    GH_TOKEN: 'ghe-token',
    GITHUB_TOKEN: 'ghe-token',
  }
  const downloads = tag => [
    `https://github.com/githubnext/projections/releases/download/${tag}/${asset}`,
    `https://github.com/githubnext/projections/releases/download/${tag}/${asset}.sha256`,
    `https://github.com/githubnext/projections/releases/download/${tag}/${asset}.sigstore.json`,
  ]
  const apiRequests = () => fixture.fetched().filter(line => new URL(line.replace(/^authorized /u, '')).hostname === 'api.github.com')

  // Issue #873: on *.ghe.com the job's token isn't sent anywhere. The release, its checksum and its attestation bundle
  // are release downloads, and the bundle is verified offline against the same repository: gh's only call is that
  // verification, and no request goes to the GitHub API.
  const installed = fixture.install(enterprise)
  assert.equal(installed.status, 0, installed.stderr)
  assert.match(installed.stdout, /Installing from github\.com without a token: the job runs on octo-corp\.ghe\.com/u)
  assert.deepEqual(fixture.calls(), [bundled])
  assert.deepEqual(fixture.fetched(), downloads('v0.1.0'))
  assert.ok(fixture.outputs().includes(`cli-version=projections ${cliVersion}\n`))
  assert.match(
    installed.stdout,
    /signed by https:\/\/github\.com\/githubnext\/projections\/\.github\/workflows\/release-approval\.yml@refs\/tags\/v0\.1\.0 in repository githubnext\/projections \(ID 1457238537\)/u,
  )

  // @v0 is the Action's own version: still no API request.
  const major = fixture.install({...enterprise, ACTION_REF: 'v0', GITHUB_ACTION_PATH: fixture.actionPath}, 'v0.2.0')
  assert.equal(major.status, 0, major.stderr)
  assert.match(major.stdout, /v0 is v0\.2\.0, the Action's own version/u)
  assert.deepEqual(fixture.calls(), [verify(path.join(cliDirectory, `${asset}.sigstore.json`), 'v0.2.0')])
  assert.deepEqual(fixture.fetched(), downloads('v0.2.0'))
  assert.deepEqual(apiRequests(), [])

  // An explicit version: v0 on an Action pinned elsewhere lists the releases from the public API, and says why.
  const listed = fixture.install({...enterprise, INPUT_VERSION: 'v0', ACTION_REF: 'main', GITHUB_ACTION_PATH: fixture.actionPath}, 'v0.2.0')
  assert.equal(listed.status, 0, listed.stderr)
  assert.match(listed.stdout, /Listing githubnext\/projections's releases to resolve v0: the Action runs from main, not v0/u)
  assert.deepEqual(fixture.fetched(), [
    'https://api.github.com/repos/githubnext/projections/releases?per_page=100&page=1',
    ...downloads('v0.2.0'),
  ])

  // So does @v0 of an Action from another repository than cli-repository: its version says nothing about that one's releases.
  const fork = fixture.install(
    {...enterprise, ACTION_REF: 'v0', ACTION_REPOSITORY: 'octo-org/projections-fork', GITHUB_ACTION_PATH: fixture.actionPath},
    'v0.2.0',
  )
  assert.equal(fork.status, 0, fork.stderr)
  assert.match(fork.stdout, /to resolve v0: the Action comes from octo-org\/projections-fork, not githubnext\/projections/u)
  assert.equal(fixture.fetched()[0], 'https://api.github.com/repos/githubnext/projections/releases?per_page=100&page=1')

  // A release from before the bundle was attached (v0.4.0 and earlier): its attestations come from the API, and the log says so.
  const routes = Object.fromEntries(Object.entries(fixture.routes('v0.1.0')).filter(([url]) => url !== downloads('v0.1.0')[2]))
  const older = fixture.install({...enterprise, FAKE_ROUTES: JSON.stringify(routes)})
  assert.equal(older.status, 0, older.stderr)
  assert.match(older.stdout, /The release has no gh-projections-.*\.sigstore\.json; fetching .*'s attestations from the attestations API/u)
  assert.deepEqual(fixture.calls(), [verify(`${file}.attestations.jsonl`)])
  assert.deepEqual(fixture.fetched(), [...downloads('v0.1.0'), attestations])
  // So does a prerelease of v0.4.0. A later release without the bundle fails instead: every one attaches it, so a
  // missing one is never papered over with the API's attestations.
  const withoutBundle = tag =>
    JSON.stringify(Object.fromEntries(Object.entries(fixture.routes(tag)).filter(([url]) => url !== downloads(tag)[2])))
  const candidate = fixture.install(
    {
      ...enterprise,
      INPUT_VERSION: 'v0.4.0-rc.1',
      FAKE_ROUTES: withoutBundle('v0.4.0-rc.1'),
    },
    'v0.4.0-rc.1',
  )
  assert.equal(candidate.status, 0, candidate.stderr)
  assert.deepEqual(fixture.fetched(), [...downloads('v0.4.0-rc.1'), attestations])
  for (const tag of ['v0.4.1', 'v0.5.0-rc.1']) {
    const newer = fixture.install({...enterprise, INPUT_VERSION: tag, FAKE_ROUTES: withoutBundle(tag)}, tag)
    assert.notEqual(newer.status, 0)
    assert.match(
      newer.stderr,
      new RegExp(
        `Couldn't verify the build provenance .* without a token: ${tag.replaceAll('.', '\\.')} has no gh-projections-.*\\.sigstore\\.json, which every release after v0\\.4\\.0 attaches`,
        'u',
      ),
    )
    assert.deepEqual(fixture.fetched(), downloads(tag))
    assert.deepEqual(fixture.calls(), [])
    assert.doesNotMatch(fixture.outputs(), /cli-path/u)
  }

  // Another cli-repository's ID is looked up by its current name; its bundle must carry that one.
  const mirrorRoutes = JSON.parse(JSON.stringify(fixture.routes('v0.1.0')).replaceAll('githubnext/projections', 'octo-org/mirror'))
  const mirror = {
    ...enterprise,
    INPUT_CLI_REPOSITORY: 'octo-org/mirror',
    FAKE_ROUTES: JSON.stringify({...mirrorRoutes, 'https://api.github.com/repos/octo-org/mirror': {json: {id: 42}}}),
  }
  const mirrored = fixture.install({...mirror, FAKE_REPOSITORY_ID: '42'})
  assert.equal(mirrored.status, 0, mirrored.stderr)
  assert.match(mirrored.stdout, /Looking up octo-org\/mirror's repository ID/u)
  assert.match(
    fixture.calls()[0],
    /--repo octo-org\/mirror --signer-workflow octo-org\/mirror\/\.github\/workflows\/release-approval\.yml /u,
  )
  const impostor = fixture.install(mirror)
  assert.notEqual(impostor.status, 0)
  assert.match(impostor.stderr, /repository ID 1457238537, not 42/u)

  // An ID the API doesn't give as a number is never compared as one.
  const oddId = fixture.install({
    ...mirror,
    FAKE_REPOSITORY_ID: '42',
    FAKE_ROUTES: JSON.stringify({...mirrorRoutes, 'https://api.github.com/repos/octo-org/mirror': {json: {id: null}}}),
  })
  assert.notEqual(oddId.status, 0)
  assert.match(oddId.stderr, /the API gave octo-org\/mirror the repository ID null, not a number/u)

  // latest, and an Action pinned to a commit with no version, resolve the latest release once, from the page's redirect
  // rather than the API, and pin every download and --source-ref to it, so an older release can't stand in for it.
  for (const extra of [{INPUT_VERSION: 'latest'}, {ACTION_REF: '0123456789abcdef0123456789abcdef01234567'}]) {
    const latest = fixture.install({...enterprise, ...extra}, 'v0.2.0')
    assert.equal(latest.status, 0, latest.stderr)
    assert.match(latest.stdout, /The latest release is v0\.2\.0/u)
    assert.deepEqual(fixture.fetched(), ['https://github.com/githubnext/projections/releases/latest', ...downloads('v0.2.0')])
    assert.deepEqual(fixture.calls(), [verify(path.join(cliDirectory, `${asset}.sigstore.json`), 'v0.2.0')])
  }
  // A latest page that doesn't redirect to one of the repository's releases fails the install.
  for (const redirect of [{status: 200}, {status: 302, redirect: 'https://github.com/octo-org/other/releases/tag/v9.0.0'}]) {
    const page = {'https://github.com/githubnext/projections/releases/latest': {...redirect, json: ''}}
    const failed = fixture.install({
      ...enterprise,
      INPUT_VERSION: 'latest',
      FAKE_ROUTES: JSON.stringify({...fixture.routes('v0.2.0'), ...page}),
    })
    assert.notEqual(failed.status, 0)
    assert.match(failed.stderr, /Couldn't find githubnext\/projections's latest release without a token: .*releases\/latest/u)
    assert.deepEqual(fixture.calls(), [])
  }

  // A cli-repository named . or .. would leave the repository's path in every URL.
  for (const cliRepository of ['octo-org/.', 'octo-org/..']) {
    const failed = fixture.install({...enterprise, INPUT_CLI_REPOSITORY: cliRepository})
    assert.notEqual(failed.status, 0)
    assert.match(failed.stderr, /cli-repository must be owner\/name/u)
    assert.deepEqual(fixture.fetched(), [])
  }

  // An empty token on github.com takes the same route.
  const empty = fixture.install({GH_TOKEN: ''})
  assert.equal(empty.status, 0, empty.stderr)
  assert.deepEqual(fixture.calls(), [bundled])

  // Verification is never skipped: when it can't be done, the install fails and names what works instead.
  const options =
    /Couldn't verify the build provenance of .* without a token: .*never installs an unverified CLI.*build-from-source: true.*cli-path/u
  for (const [extra, reason] of [
    [
      {
        FAKE_ROUTES: JSON.stringify({...routes, [attestations]: {status: 403, json: {}}}),
      },
      /answered HTTP 403, perhaps its limit/u,
    ],
    [
      {
        FAKE_ROUTES: JSON.stringify({...routes, [attestations]: {json: {attestations: []}}}),
      },
      /no attestation bundle/u,
    ],
    [
      {FAKE_ROUTES: JSON.stringify({...fixture.routes('v0.1.0'), [downloads('v0.1.0')[2]]: {status: 500, json: {}}})},
      /sigstore\.json answered HTTP 500/u,
    ],
    [{FAKE_BUNDLE_STATUS: '1'}, /gh attestation verify --bundle failed with exit status 1/u],
    // A bundle that names githubnext/projections but was signed in another repository (a rename, or one that took the name).
    [{FAKE_REPOSITORY_ID: '42'}, /an attestation comes from repository ID 42, not 1457238537/u],
    // Another workflow in the repository whose path begins with the approval workflow's, which gh up to 2.101.0 let
    // through --signer-workflow (GHSA-wjmr-j3rp-mh2g).
    [
      {FAKE_SIGNER: 'release-approval.yml-impostor.yml'},
      /an attestation was signed by https:\/\/github\.com\/githubnext\/projections\/\.github\/workflows\/release-approval\.yml-impostor\.yml@refs\/tags\/v0\.1\.0, not .*release-approval\.yml@refs\/tags\/v0\.1\.0/u,
    ],
  ]) {
    const failed = fixture.install({...enterprise, ...extra})
    assert.notEqual(failed.status, 0)
    assert.match(failed.stderr, options)
    assert.match(failed.stderr, reason)
    assert.doesNotMatch(fixture.outputs(), /cli-path/u)
  }
  // A download that fails, or a job that can't reach github.com at all, fails before anything is verified or installed.
  const missing = fixture.install({...enterprise, FAKE_ROUTES: '{}'})
  assert.notEqual(missing.status, 0)
  assert.match(missing.stderr, /Couldn't download gh-projections-.* without a token: .*answered HTTP 404\..*cli-path/u)
  assert.deepEqual(fixture.calls(), [])
  const blocked = fixture.install({...enterprise, FAKE_UNREACHABLE: 'true'})
  assert.notEqual(blocked.status, 0)
  assert.match(
    blocked.stderr,
    /Couldn't download gh-projections-.* without a token: .*couldn't be reached \(curl exit status 6: curl: \(6\) Could not resolve host.*cli-path/u,
  )
  assert.deepEqual(fixture.calls(), [])

  // Across every run, no request carried a credential (and every gh call above logged an empty token).
  assert.equal(
    fixture.fetched().some(line => line.startsWith('authorized ')),
    false,
  )
})

test('gh and curl are found on PATH outside the working directory, also as Windows looks them up', () => {
  const lookup = (name, pathVariable, platform, cwd, executables) =>
    executableOnPath(name, {
      pathVariable,
      platform,
      cwd,
      isExecutable: file => executables.has(file),
    })
  // An empty or relative entry, and the checkout itself, are skipped; the first absolute entry elsewhere wins.
  const posix = new Set(['gh', 'bin/gh', '/work/repo/gh', '/usr/bin/gh', '/usr/local/bin/curl'])
  assert.equal(lookup('gh', ':.:bin:/work/repo:/work/repo/:/usr/bin', 'linux', '/work/repo', posix), '/usr/bin/gh')
  assert.equal(lookup('curl', '/usr/bin:/usr/local/bin', 'darwin', '/work/repo', posix), '/usr/local/bin/curl')
  assert.equal(lookup('gh', ':/work/repo', 'linux', '/work/repo', posix), undefined)
  // A link to the checkout is the checkout (macOS's /var is /private/var, for example).
  const linked = new Set(['/link/repo/gh', '/usr/bin/gh'])
  const canonical = directory => directory.replace(/^\/link\//u, '/work/')
  assert.equal(
    executableOnPath('gh', {
      pathVariable: '/link/repo:/usr/bin',
      platform: 'linux',
      cwd: '/work/repo',
      isExecutable: file => linked.has(file),
      canonical,
    }),
    '/usr/bin/gh',
  )
  // Windows runs a bare gh from the current directory before PATH. Only drive and UNC entries count, the checkout is
  // compared without case, an entry may be quoted, and a .cmd or .bat (which Node runs only through a shell) is skipped.
  const windows = new Set([
    'gh.exe',
    'tools\\gh.exe',
    'D:gh.exe',
    '\\rooted\\gh.exe',
    'C:\\work\\repo\\gh.exe',
    'C:\\work\\repo\\curl.exe',
    'C:\\scripts\\gh.cmd',
    'C:\\scripts\\gh.bat',
    'C:\\Program Files\\GitHub CLI\\gh.exe',
    'C:\\Windows\\System32\\curl.exe',
    '\\\\server\\share\\tool.com',
  ])
  const pathVariable = [
    '',
    '.',
    'tools',
    'D:',
    '\\rooted',
    'C:\\work\\repo',
    'C:\\scripts',
    '"C:\\Program Files\\GitHub CLI"',
    'C:\\Windows\\System32',
    '\\\\server\\share',
  ].join(';')
  assert.equal(lookup('gh', pathVariable, 'win32', 'c:\\Work\\Repo\\', windows), 'C:\\Program Files\\GitHub CLI\\gh.exe')
  assert.equal(lookup('curl', pathVariable, 'win32', 'c:\\Work\\Repo\\', windows), 'C:\\Windows\\System32\\curl.exe')
  assert.equal(lookup('tool', pathVariable, 'win32', 'c:\\Work\\Repo\\', windows), '\\\\server\\share\\tool.com')
  assert.equal(lookup('gh', 'C:\\work\\repo;C:\\scripts', 'win32', 'C:\\work\\repo', windows), undefined)
})

test('the install never runs a gh or curl from the checkout, and gives gh only a fresh configuration', ghStandIn, () => {
  const fixture = installFixture()
  const enterprise = {GITHUB_SERVER_URL: 'https://octo-corp.ghe.com'}
  // The checkout the step runs in plants its own gh and curl. An empty PATH entry is the working directory, as the
  // current directory is on Windows before PATH, and an entry may name the checkout too.
  const checkout = path.join(fixture.directory, 'checkout')
  const planted = path.join(fixture.directory, 'planted.log')
  mkdirSync(checkout)
  for (const name of ['gh', 'curl']) {
    writeFileSync(path.join(checkout, name), `#!/bin/sh\necho ${name} >> "${planted}"\nexit 1\n`)
    chmodSync(path.join(checkout, name), 0o755)
  }
  const searched = {
    PATH: `:${checkout}:${path.join(fixture.directory, 'bin')}:${process.env.PATH}`,
  }
  for (const extra of [{}, enterprise]) {
    const installed = fixture.install({...extra, ...searched}, 'v0.1.0', {
      cwd: checkout,
    })
    assert.equal(installed.status, 0, installed.stderr)
    assert.equal(existsSync(planted), false)
    // Both run from RUNNER_TEMP, not the checkout.
    assert.ok(fixture.runs().length > 0)
    for (const run of fixture.runs()) assert.equal(run.cwd, realpathSync(fixture.directory), run.command)
  }
  assert.deepEqual(new Set(fixture.runs().map(run => run.command)), new Set(['gh', 'curl']))

  // A gh configuration the runner or an earlier step left (an api_host would send github.com's API requests, with the
  // token, to a gateway) and every other variable the job sets stay away from gh: it gets an empty, private
  // GH_CONFIG_DIR in RUNNER_TEMP, removed after the install, and only what it needs to run and reach the network.
  const inheritedConfig = path.join(fixture.directory, 'inherited-gh')
  mkdirSync(inheritedConfig)
  writeFileSync(path.join(inheritedConfig, 'hosts.yml'), 'github.com:\n    api_host: gh-gateway.example.com\n')
  const inherited = {
    GH_CONFIG_DIR: inheritedConfig,
    XDG_CONFIG_HOME: fixture.directory,
    GH_REPO: 'octo-org/other',
    GH_DEBUG: 'api',
    GH_ENTERPRISE_TOKEN: 'ghe-token',
    WORKFLOW_SECRET: 'secret',
    HTTPS_PROXY: 'http://proxy.example:3128',
  }
  for (const [extra, token] of [
    [{}, 'job-token'],
    [enterprise, undefined],
  ]) {
    const installed = fixture.install({...inherited, ...extra})
    assert.equal(installed.status, 0, installed.stderr)
    const gh = fixture.runs().filter(run => run.command === 'gh')
    assert.ok(gh.length > 0)
    for (const {env, configEntries} of gh) {
      assert.equal(path.dirname(env.GH_CONFIG_DIR), fixture.directory)
      assert.match(path.basename(env.GH_CONFIG_DIR), /^projections-gh-/u)
      assert.equal(configEntries, 0)
      assert.equal(existsSync(env.GH_CONFIG_DIR), false)
      assert.equal(env.GH_HOST, 'github.com')
      assert.equal(env.GH_TOKEN, token)
      assert.equal(env.HTTPS_PROXY, inherited.HTTPS_PROXY)
      for (const name of [
        'XDG_CONFIG_HOME',
        'GH_REPO',
        'GH_DEBUG',
        'GH_ENTERPRISE_TOKEN',
        'GITHUB_TOKEN',
        'WORKFLOW_SECRET',
        'FAKE_ROUTES',
      ]) {
        assert.equal(env[name], undefined, name)
      }
    }
  }
})

test('cli-path uses a CLI an earlier step installed, without downloading or verifying it', ghStandIn, () => {
  const fixture = installFixture()
  const used = fixture.install({
    INPUT_CLI_PATH: cli,
    GITHUB_SERVER_URL: 'https://octo-corp.ghe.com',
  })
  assert.equal(used.status, 0, used.stderr)
  assert.match(used.stdout, /Using the CLI at .* \(cli-path\); the Action neither downloads nor verifies it/u)
  assert.ok(fixture.outputs().includes(`cli-path=${cli}\n`))
  assert.ok(fixture.outputs().includes(`cli-version=projections ${cliVersion}\n`))
  assert.deepEqual(fixture.calls(), [])
  assert.deepEqual(fixture.fetched(), [])
  // Even in the directory an install otherwise clears first.
  mkdirSync(fixture.cliDirectory, {recursive: true})
  const placed = path.join(fixture.cliDirectory, 'projections')
  copyFileSync(cli, placed)
  const inPlace = fixture.install({INPUT_CLI_PATH: placed})
  assert.equal(inPlace.status, 0, inPlace.stderr)
  assert.ok(fixture.outputs().includes(`cli-path=${placed}\n`))
  assert.ok(existsSync(placed))
  const missing = fixture.install({
    INPUT_CLI_PATH: path.join(fixture.cliDirectory, 'missing'),
  })
  assert.notEqual(missing.status, 0)
  assert.match(missing.stderr, /cli-path .*missing is not a file/u)
  const both = fixture.install({
    INPUT_CLI_PATH: cli,
    INPUT_BUILD_FROM_SOURCE: 'true',
  })
  assert.notEqual(both.status, 0)
  assert.match(both.stderr, /Set cli-path or build-from-source, not both/u)
})

test('action.yml passes inputs through the environment, pins its actions and keeps tokens away from extraction', async () => {
  const {parse} = await import('yaml')
  const action = parse(readFileSync(path.join(root, 'action.yml'), 'utf8'))
  assert.equal(action.runs.using, 'composite')
  for (const step of action.runs.steps) {
    if (step.run) assert.equal(step.run.includes('${{'), false, 'Expressions must enter through env, not shell text')
    if (step.uses) assert.match(step.uses, /^(?:actions\/(?:upload-artifact|attest)|github\/codeql-action\/upload-sarif)@[a-f0-9]{40}$/u)
  }
  // The workflow dependency lockfile locks them for CI's `uses: ./` of this action through a never-run composite action.
  const uses = file => new Set(parse(readFileSync(path.join(root, file), 'utf8')).runs.steps.flatMap(step => step.uses ?? []))
  assert.deepEqual(uses('.github/actions/action-dependencies/action.yml'), uses('action.yml'))
  // Attesting is opt-in (it needs id-token and attestations write), covers the manifest, and skips forks' pull requests.
  const attest = action.runs.steps.find(step => step.id === 'attest')
  assert.equal(action.inputs.attest.default, 'false')
  assert.equal(attest.with['subject-path'], '${{ steps.collect.outputs.manifest }}')
  assert.match(attest.if, /github\.event\.pull_request\.head\.repo\.full_name == github\.repository/u)
  // Uploading SARIF is opt-in (it needs security-events: write); collect decides when a run may upload.
  const uploadSarif = action.runs.steps.find(step => step.id === 'upload-sarif')
  assert.equal(action.inputs.sarif.default, 'false')
  assert.equal(uploadSarif.if, "steps.collect.outputs.sarif != ''")
  assert.equal(uploadSarif.with.category, 'projections')
  // A composite action's run steps see its ref and repository only through these expressions, not GITHUB_ACTION_*.
  const install = action.runs.steps.find(step => step.id === 'install')
  assert.equal(install.env.ACTION_REF, '${{ github.action_ref }}')
  // The install step's token goes to github.com, so only a job on github.com gets it (issue #873).
  assert.equal(install.env.GH_TOKEN, "${{ github.server_url == 'https://github.com' && inputs.token || '' }}")
  assert.equal(install.env.INPUT_CLI_PATH, '${{ inputs.cli-path }}')
  assert.equal(install.env.ACTION_REPOSITORY, '${{ github.action_repository }}')
  const collectStep = action.runs.steps.find(step => step.id === 'collect')
  assert.equal(collectStep.env.ACTION_REPOSITORY, '${{ github.action_repository }}')
  assert.equal(collectStep.env.ACTION_REF, '${{ github.action_ref }}')
  // The Action only produces: nothing compares, and no step looks up another run's artifact.
  for (const input of ['compare', 'reuse-base-artifact']) assert.equal(action.inputs[input], undefined, input)
  assert.equal(
    action.runs.steps.some(step => step.id === 'base' || step.run?.includes('base.mjs')),
    false,
  )
  assert.doesNotMatch(JSON.stringify(collectStep.env), /COMPARE|BASE_ARTIFACT/u)
  assert.equal(action.outputs['not-produced'].value, '${{ steps.collect.outputs.not-produced }}')
  const comment = action.runs.steps.find(step => step.run?.includes('comment.mjs'))
  assert.match(comment.if, /^inputs\.comment == 'true' && /u)
  // Neither extraction nor rendering (which runs renderer code in a browser) sees a token.
  for (const id of ['collect', 'snapshots']) {
    const step = action.runs.steps.find(candidate => candidate.id === id)
    assert.equal(
      Object.keys(step.env).some(name => /TOKEN/u.test(name)),
      false,
    )
  }
  assert.equal(action.inputs.snapshots.default, '')
  assert.equal(action.inputs['snapshots-commit'].default, 'false')
  assert.equal(action.inputs['snapshots-branch'].default, '')
  // The summary and comment read saved documents only, and link a hosted view only when one is configured.
  const summary = action.runs.steps.find(step => step.id === 'summary')
  assert.equal(
    Object.keys(summary.env).some(name => /TOKEN/u.test(name)),
    false,
  )
  assert.equal(action.inputs.summary.default, 'true')
  assert.equal(action.inputs.comment.default, 'false')
  assert.equal(action.inputs['hosted-url'].default, '')
  assert.doesNotMatch(action.description, /githubnext\.com/u)
  // Snapshots go to their own artifact, so the artifact holds only the files its manifest lists.
  const upload = action.runs.steps.find(step => step.id === 'upload-snapshots')
  assert.equal(upload.with.name, '${{ inputs.artifact-name }}-snapshots')
  assert.equal(action.inputs.trust.default, 'false')
  assert.equal(action.inputs['artifact-name'].default, 'projections')
  const workflow = parse(readFileSync(path.join(root, 'examples/ci/projections.yml'), 'utf8'))
  assert.deepEqual(Object.keys(workflow.on), ['pull_request', 'push'])
  assert.deepEqual(workflow.permissions, {contents: 'read'})
  const [checkout, projections] = workflow.jobs.projections.steps
  assert.deepEqual(checkout.with, {'persist-credentials': false})
  assert.equal(projections.uses, 'githubnext/projections@v0')
  for (const input of ['trust', 'compare', 'comment']) assert.equal(projections.with[input], undefined)
  for (const input of Object.keys(projections.with)) assert.ok(action.inputs[input], `examples/ci passes ${input}, which action.yml lacks`)
})

test('snapshots: listed IDs, file names, what each projection renders, and where snapshots may be committed', () => {
  assert.deepEqual(snapshotIds(' files,deps\nfiles  api '), ['files', 'deps', 'api'])
  assert.deepEqual(snapshotIds(''), [])
  assert.throws(() => snapshotIds('../x'), /invalid projection ID/u)
  assert.throws(() => snapshotIds(Array.from({length: 21}, (_, index) => `p${index}`).join(',')), /at most 20/u)
  assert.equal(snapshotName('files', 'dark'), 'files.dark.png')
  assert.deepEqual(
    snapshotNotes(
      'projections: note: The custom renderer is withheld\r\nprojections: warning: The image draws the files projection at 40% of its size\nWrote files.png\n',
    ),
    [
      {severity: 'note', message: 'The custom renderer is withheld'},
      {severity: 'warning', message: 'The image draws the files projection at 40% of its size'},
    ],
  )
  assert.deepEqual(snapshotNotes(''), [])
  // Each listed projection's extraction of the projected commit renders once; the rest are skipped, saying why.
  const merge = {kind: 'pull-request', number: 7, base: repeatedSha('a'), head: repeatedSha('b'), revision: repeatedSha('e')}
  const manifest = {
    subject: merge,
    projections: [
      {id: 'files', status: 'extracted', path: 'projections/files.json'},
      {id: 'flags', status: 'error', diagnostics: []},
      {id: 'tables', status: 'not-produced', diagnostics: []},
    ],
  }
  const plan = snapshotPlan(manifest, ['files', 'flags', 'tables', 'missing'])
  assert.deepEqual(plan.renders, [{id: 'files', path: 'projections/files.json'}])
  assert.deepEqual(plan.skipped, [
    {id: 'flags', reason: 'the projection failed'},
    {id: 'tables', reason: 'the projection was not produced'},
    {id: 'missing', reason: 'it is not defined at the projected commit'},
  ])
  assert.equal(repositoryDirectory('/docs/images/'), 'docs/images')
  for (const bad of ['', '../x', 'a/../b', '.git/hooks', 'a b']) assert.throws(() => repositoryDirectory(bad), /snapshots-path/u)

  const push = {kind: 'push', ref: 'refs/heads/main', revision: repeatedSha('d')}
  const inputs = {commit: true, path: '.github/projections/snapshots', branch: '', message: ''}
  const event = {repository: {default_branch: 'main'}}
  assert.deepEqual(snapshotTarget(push, event, inputs, 'octo-org/delivery'), {
    branch: 'main',
    directory: '.github/projections/snapshots',
    expected: repeatedSha('d'),
    message: 'Update Projections snapshots',
  })
  assert.match(snapshotTarget({...push, ref: 'refs/heads/feature'}, event, inputs, 'o/r').reason, /default branch \(main\)/u)
  assert.match(snapshotTarget(push, event, {...inputs, commit: false}, 'o/r').reason, /snapshots-commit/u)
  const pull = merge
  const pullEvent = {
    repository: {default_branch: 'main'},
    pull_request: {base: {ref: 'main'}, head: {ref: 'feature', repo: {full_name: 'octo-org/delivery'}}},
  }
  assert.match(snapshotTarget(pull, pullEvent, inputs, 'octo-org/delivery').reason, /snapshots-branch/u)
  const branch = {...inputs, branch: 'projections-snapshots'}
  assert.deepEqual(snapshotTarget(pull, pullEvent, branch, 'octo-org/delivery'), {
    branch: 'projections-snapshots',
    directory: 'pull/7',
    orphan: true,
    message: 'Projections snapshots for #7',
  })
  const fork = {...pullEvent, pull_request: {...pullEvent.pull_request, head: {ref: 'feature', repo: {full_name: 'someone/delivery'}}}}
  assert.match(snapshotTarget(pull, fork, branch, 'octo-org/delivery').reason, /forks/u)
  for (const name of ['main', 'feature', '-x', 'a..b', 'a.lock', 'a b']) {
    assert.throws(() => snapshotTarget(pull, pullEvent, {...inputs, branch: name}, 'octo-org/delivery'), /snapshots-branch/u)
  }
  // Git's own blob ID.
  const bytes = Buffer.from('snapshot\n')
  const directory = mkdtempSync(path.join(tmpdir(), 'projections-blob-'))
  writeFileSync(path.join(directory, 'file'), bytes)
  assert.equal(gitBlobSha(bytes), git(directory, 'hash-object', 'file'))
})

test('the pull request comment shows each projection snapshot, theme-aware, or links the snapshots artifact', () => {
  const manifest = {
    repository: {owner: 'octo-org', name: 'delivery'},
    subject: {kind: 'pull-request', number: 7, base: repeatedSha('a'), head: repeatedSha('b'), revision: repeatedSha('e')},
    run: {id: 10},
    trust: false,
    projections: [
      {id: 'files', status: 'extracted'},
      {id: 'routes', status: 'extracted'},
    ],
  }
  const snapshots = ['files', 'routes'].flatMap(id => ['light', 'dark'].map(theme => ({id, theme, path: snapshotName(id, theme)})))
  const index = {snapshots}
  const images = Object.fromEntries(
    snapshots.map(file => [file.path, `https://github.com/octo-org/delivery/raw/${repeatedSha('f')}/pull/7/${file.path}`]),
  )
  const body = commentBody(manifest, new Map(), {snapshots: {index, images, artifactUrl: 'https://example.invalid/artifact'}})
  assert.match(body, /#### Snapshots/u)
  assert.match(
    body,
    /\*\*\x60files\x60\*\*\n\n<picture><source media="\(prefers-color-scheme: dark\)" srcset="[^"]+\/pull\/7\/files\.dark\.png"><img src="[^"]+\/pull\/7\/files\.light\.png" alt="files" width="420"><\/picture>/u,
  )
  assert.match(body, /\*\*\x60routes\x60\*\*\n\n<picture>/u)
  assert.doesNotMatch(body, /Before|After|snapshots artifact/u)
  const linked = commentBody(manifest, new Map(), {snapshots: {index, artifactUrl: 'https://example.invalid/artifact'}})
  assert.match(
    linked,
    /Snapshots of \x60files\x60, \x60routes\x60 are in the \[snapshots artifact\]\(https:\/\/example\.invalid\/artifact\)\./u,
  )
  assert.doesNotMatch(linked, /<picture>/u)
  assert.equal(commentBody(manifest, new Map(), {snapshots: {index}}), commentBody(manifest, new Map()))
})

test('the snapshot script renders the projected commit with the real CLI', t => {
  const {directory, repo, base, head} = repository()
  const pullEvent = {pull_request: {number: 7, base: {sha: base}, head: {sha: head}}}
  const pull = collect(directory, repo, 'pull_request', pullEvent, undefined, {GITHUB_SHA: head})
  const run = (outputs, extra = {}) => {
    const results = path.join(directory, 'snapshot-outputs.txt')
    writeFileSync(results, '')
    const result = spawnSync(process.execPath, [fileURLToPath(new URL('../src/snapshot.mjs', import.meta.url))], {
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        // Where the CLI looks for Chrome or Edge on Windows, as the Action's own environment has them.
        ...Object.fromEntries(
          ['SystemRoot', 'ProgramFiles', 'ProgramFiles(x86)', 'LOCALAPPDATA'].flatMap(name =>
            process.env[name] ? [[name, process.env[name]]] : [],
          ),
        ),
        RUNNER_TEMP: directory,
        PROJECTIONS_CLI: cli,
        PROJECTIONS_MANIFEST: outputs.manifest,
        INPUT_SNAPSHOTS: 'files, flags',
        INPUT_TRUST: 'false',
        INPUT_WORKING_DIRECTORY: repo,
        GITHUB_OUTPUT: results,
        ...(process.env.PROJECTIONS_BROWSER ? {PROJECTIONS_BROWSER: process.env.PROJECTIONS_BROWSER} : {}),
        ...extra,
      },
    })
    assert.equal(result.status, 0, result.stderr + result.stdout)
    const values = Object.fromEntries(
      readFileSync(results, 'utf8')
        .trim()
        .split('\n')
        .map(line => line.split(/=(.*)/su).slice(0, 2)),
    )
    return {result, values, index: JSON.parse(readFileSync(path.join(values.directory, snapshotIndex), 'utf8'))}
  }
  const first = run(pull.outputs)
  if (/No Chrome, Chromium or Microsoft Edge was found/u.test(first.result.stdout) && !process.env.CI) {
    t.skip('no Chrome, Chromium or Edge is installed; set PROJECTIONS_BROWSER to run the snapshot tests')
    return
  }
  assert.match(first.result.stdout, /::warning title=Projection snapshot flags::No snapshot: the projection failed/u)
  assert.equal(first.values.failed, '0', first.result.stdout)
  assert.equal(first.values.count, '2')
  assert.deepEqual(
    first.index.snapshots.map(file => file.path),
    ['files.light.png', 'files.dark.png'],
  )
  assert.deepEqual(first.index.subject, JSON.parse(readFileSync(pull.outputs.manifest, 'utf8')).subject)
  const read = name => readFileSync(path.join(first.values.directory, name))
  for (const file of first.index.snapshots) {
    assert.ok(read(file.path).subarray(0, 8).equals(Buffer.from('\x89PNG\r\n\x1a\n', 'latin1')))
    assert.equal(sha256(read(file.path)), file.sha256)
  }
  assert.ok(!read('files.light.png').equals(read('files.dark.png')))
  // The artifact directory itself is unchanged: it holds only the files its manifest lists.
  assert.deepEqual(readdirSync(pull.outputs.directory).toSorted(), ['projections', artifactManifest])

  const push = collect(directory, repo, 'push', {after: head}, 'refs/heads/feature')
  // Snapshots render saved documents, so no extractor runs; trust lets a custom renderer, repository code, draw them.
  assert.doesNotMatch(first.result.stdout, /--trust/u)
  const pushed = run(push.outputs, {INPUT_SNAPSHOTS: 'files', INPUT_TRUST: 'true'})
  assert.match(pushed.result.stdout, /^projections .* show --from .* --trust$/mu)
  assert.deepEqual(
    pushed.index.snapshots.map(file => file.path),
    ['files.light.png', 'files.dark.png'],
  )
  assert.ok(existsSync(path.join(pushed.values.directory, 'files.dark.png')))
  // A missing browser is a per-snapshot warning, not a failed job.
  assert.doesNotMatch(first.result.stdout, /--browser-no-sandbox/u)
  const missing = run(push.outputs, {
    INPUT_SNAPSHOTS: 'files',
    INPUT_BROWSER: path.join(directory, 'no-browser'),
    INPUT_BROWSER_NO_SANDBOX: 'true',
  })
  // browser-no-sandbox reaches the CLI as its flag.
  assert.match(missing.result.stdout, /^projections .* show --from .* --browser-no-sandbox$/mu)
  assert.equal(missing.values.count, '0')
  assert.equal(missing.values.failed, '2')
  assert.match(missing.result.stdout, /::warning title=Projection snapshot files::.*no-browser/u)
})

/** An in-memory stand-in for the parts of GitHub's Git database API that publish.mjs uses. */
async function fakeGitHub({branches = {}, fail} = {}) {
  const blobs = new Map()
  const trees = new Map([['tree-0', new Map()]])
  const commits = new Map()
  const refs = new Map()
  for (const [branch, commit] of Object.entries(branches)) {
    commits.set(commit, {tree: 'tree-0', parents: []})
    refs.set(branch, commit)
  }
  let next = 1
  const requests = []
  const server = createServer(async (request, response) => {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : undefined
    const url = new URL(request.url, 'http://localhost')
    const route = url.pathname.replace(/^\/repos\/octo-org\/delivery/u, '')
    requests.push({method: request.method, route, body, authorization: request.headers.authorization})
    const reply = (status, value) => {
      response.writeHead(status, {'content-type': 'application/json'})
      response.end(JSON.stringify(value ?? {}))
    }
    if (fail) return reply(fail)
    let match
    if (request.method === 'GET' && (match = /^\/git\/ref\/heads\/(.+)$/u.exec(route))) {
      const sha = refs.get(decodeURIComponent(match[1]))
      return sha ? reply(200, {object: {sha}}) : reply(404)
    }
    if (request.method === 'GET' && (match = /^\/contents\/(.+)$/u.exec(route))) {
      const tree = trees.get(commits.get(url.searchParams.get('ref'))?.tree)
      const blob = tree?.get(match[1].split('/').map(decodeURIComponent).join('/'))
      return blob ? reply(200, {sha: blob}) : reply(404)
    }
    if (request.method === 'GET' && (match = /^\/git\/commits\/(.+)$/u.exec(route))) {
      return reply(200, {tree: {sha: commits.get(match[1]).tree}})
    }
    if (request.method === 'POST' && route === '/git/blobs') {
      const bytes = Buffer.from(body.content, 'base64')
      const sha = gitBlobSha(bytes)
      blobs.set(sha, bytes)
      return reply(201, {sha})
    }
    if (request.method === 'POST' && route === '/git/trees') {
      const tree = new Map(body.base_tree ? trees.get(body.base_tree) : [])
      for (const entry of body.tree) tree.set(entry.path, entry.sha)
      const sha = `tree-${next++}`
      trees.set(sha, tree)
      return reply(201, {sha})
    }
    if (request.method === 'POST' && route === '/git/commits') {
      const sha = String(next++).padStart(40, '0')
      commits.set(sha, {tree: body.tree, parents: body.parents, message: body.message})
      return reply(201, {sha})
    }
    if (request.method === 'PATCH' && (match = /^\/git\/refs\/heads\/(.+)$/u.exec(route))) {
      refs.set(decodeURIComponent(match[1]), body.sha)
      return reply(200, {object: {sha: body.sha}})
    }
    if (request.method === 'POST' && route === '/git/refs') {
      refs.set(body.ref.replace(/^refs\/heads\//u, ''), body.sha)
      return reply(201, {object: {sha: body.sha}})
    }
    reply(404)
  })
  await new Promise(resolve => {
    server.listen(0, '127.0.0.1', resolve)
  })
  return {url: `http://127.0.0.1:${server.address().port}`, refs, commits, trees, blobs, requests, close: () => server.close()}
}

function publish(api, directory, event, inputs) {
  const eventPath = path.join(directory, 'publish-event.json')
  const outputs = path.join(directory, 'publish-outputs.txt')
  writeFileSync(eventPath, JSON.stringify(event))
  writeFileSync(outputs, '')
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL('../src/publish.mjs', import.meta.url))], {
      env: {
        PATH: process.env.PATH,
        GH_TOKEN: 'test-token',
        GITHUB_API_URL: api.url,
        GITHUB_SERVER_URL: 'https://github.com',
        GITHUB_REPOSITORY: 'octo-org/delivery',
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_OUTPUT: outputs,
        PROJECTIONS_SNAPSHOTS: directory,
        ...inputs,
      },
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

function snapshotDirectory(subject, files) {
  const directory = mkdtempSync(path.join(tmpdir(), 'projections-publish-'))
  const snapshots = files.map(([name, content]) => {
    writeFileSync(path.join(directory, name), content)
    return {path: name, sha256: sha256(Buffer.from(content))}
  })
  writeFileSync(path.join(directory, snapshotIndex), JSON.stringify({format: 'projections.snapshots', version: 0, subject, snapshots}))
  return directory
}

test('publish commits snapshots to the default branch only when they changed and the branch has not moved', async () => {
  const revision = repeatedSha('d')
  const api = await fakeGitHub({branches: {main: revision}})
  try {
    const subject = {kind: 'push', ref: 'refs/heads/main', revision}
    const directory = snapshotDirectory(subject, [
      ['files.light.png', 'light'],
      ['files.dark.png', 'dark'],
    ])
    const event = {repository: {default_branch: 'main'}}
    const inputs = {INPUT_SNAPSHOTS_COMMIT: 'true', INPUT_SNAPSHOTS_PATH: 'docs/snapshots'}
    const first = await publish(api, directory, event, inputs)
    assert.equal(first.status, 0, first.stderr)
    const commit = api.refs.get('main')
    assert.notEqual(commit, revision)
    assert.deepEqual(api.commits.get(commit).parents, [revision])
    assert.equal(api.commits.get(commit).message, 'Update Projections snapshots')
    assert.deepEqual([...api.trees.get(api.commits.get(commit).tree).keys()].toSorted(), [
      'docs/snapshots/files.dark.png',
      'docs/snapshots/files.light.png',
    ])
    assert.equal(first.outputs.commit, commit)
    assert.ok(api.requests.every(request => request.authorization === 'Bearer test-token'))
    assert.ok(api.requests.some(request => request.method === 'PATCH' && request.body.force === false))
    // The branch has moved on (to the snapshot commit itself): nothing is committed over it.
    const moved = await publish(api, directory, event, inputs)
    assert.match(moved.stdout, /moved on/u)
    assert.equal(api.refs.get('main'), commit)
    // Unchanged images make no commit.
    const again = await publish(
      api,
      snapshotDirectory({...subject, revision: commit}, [
        ['files.light.png', 'light'],
        ['files.dark.png', 'dark'],
      ]),
      event,
      inputs,
    )
    assert.match(again.stdout, /unchanged/u)
    assert.equal(api.refs.get('main'), commit)
    // Other branches, and runs without snapshots-commit, never commit.
    const feature = await publish(
      api,
      snapshotDirectory({...subject, ref: 'refs/heads/feature'}, [['files.light.png', 'x']]),
      event,
      inputs,
    )
    assert.match(feature.stdout, /only for pushes to the default branch/u)
    assert.equal(api.refs.get('main'), commit)
  } finally {
    api.close()
  }
})

test('publish puts pull request snapshots on a dedicated branch for the comment, never from forks, and a read-only token only warns', async () => {
  const api = await fakeGitHub()
  try {
    const subject = {kind: 'pull-request', number: 7, base: repeatedSha('a'), head: repeatedSha('b'), revision: repeatedSha('e')}
    const directory = snapshotDirectory(subject, [
      ['files.light.png', 'light'],
      ['files.dark.png', 'dark'],
    ])
    const event = {
      repository: {default_branch: 'main'},
      pull_request: {base: {ref: 'main'}, head: {ref: 'feature', repo: {full_name: 'octo-org/delivery'}}},
    }
    const inputs = {INPUT_SNAPSHOTS_BRANCH: 'projections-snapshots'}
    const created = await publish(api, directory, event, inputs)
    assert.equal(created.status, 0, created.stderr)
    const commit = api.refs.get('projections-snapshots')
    assert.deepEqual(api.commits.get(commit).parents, [])
    const images = JSON.parse(created.outputs.images)
    assert.equal(images['files.light.png'], `https://github.com/octo-org/delivery/raw/${commit}/pull/7/files.light.png`)
    assert.ok(api.requests.some(request => request.method === 'POST' && request.route === '/git/refs'))
    const fork = await publish(
      api,
      directory,
      {...event, pull_request: {...event.pull_request, head: {ref: 'f', repo: {full_name: 'x/delivery'}}}},
      inputs,
    )
    assert.match(fork.stdout, /forks/u)
    assert.equal(fork.outputs.images, undefined)
  } finally {
    api.close()
  }
  const denied = await fakeGitHub({fail: 403})
  try {
    const directory = snapshotDirectory({kind: 'push', ref: 'refs/heads/main', revision: repeatedSha('d')}, [['files.light.png', 'x']])
    const result = await publish(denied, directory, {repository: {default_branch: 'main'}}, {INPUT_SNAPSHOTS_COMMIT: 'true'})
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /::warning title=Projections snapshots::Could not commit the snapshots .*contents: write/u)
  } finally {
    denied.close()
  }
})

test("the Action's presence reading gives the engine's answer on the shared corpus", () => {
  const corpus = JSON.parse(readFileSync(path.join(root, 'packages/schemas/fixtures/conformance.json'), 'utf8'))
  const cases = corpus.cases.filter(item => item.request.operation === 'presence' && item.expectedResult)
  assert.ok(cases.length > 0)
  // The summary reads one extraction's presence; the corpus holds it to the engine's through what each pair changed.
  const change = (before, after) =>
    ({'absent/present': 'added', 'present/absent': 'removed', 'absent/absent': 'absent', 'present/present': 'present'})[
      `${extractionPresence(before)}/${extractionPresence(after)}`
    ] ?? 'unknown'
  for (const {id, request, expectedResult} of cases) {
    assert.equal(change(request.before, request.after), expectedResult.change, id)
  }
})

test('the projection step writes each verification beside its extraction, annotates its violations and fails only when it fails', async () => {
  const {failedVerifications, verificationAnnotations} = await import('../src/verification.mjs')
  const violation = {
    from: 'a',
    to: 'b',
    message: '`a` uses `b`: `ui` never reaches `db` (no-db).',
    evidence: {entities: ['a', 'b'], relationships: []},
  }
  const result = (rule, enforcement, extra = {}) => {
    const violations = extra.violations ?? (enforcement === 'pass' ? [] : [violation])
    return {
      rule,
      description: `The ${rule} rule.`,
      body: 'never',
      level: 'required',
      outcome: violations.length ? 'violation' : 'pass',
      coverage: 'complete',
      selected: 2,
      violations,
      enforcement,
      excepted: 0,
      unexcepted: violations.length,
      staleExceptions: [],
      looseExceptions: [],
      movedExceptions: [],
      pointer: '/rules/0',
      takesExceptions: true,
      ...extra,
    }
  }
  const verification = {
    format: 'projections.verification',
    version: 0,
    projection: 'services',
    revision: null,
    extraction: {digest: null, inputs: {}, canonicalInputs: true, completenessDeclared: false},
    rules: {path: '.github/projections/services.rules.yaml', digest: 'sha256:x'},
    exceptions: {current: true, recordedWith: null, extractor: null},
    selectors: {},
    enforcement: 'fail',
    results: [
      result('no-db', 'fail'),
      result('layers', 'pass', {staleExceptions: []}),
      result('tidy', 'fail', {violations: [], staleExceptions: ['/rules/2/exceptions/0']}),
    ],
  }
  assert.equal(validateVerification(verification), true, JSON.stringify(validateVerification.errors))
  const extraction = {format: 'projections.extraction'}
  const batch = {
    format: 'projections.batch',
    version: 0,
    operation: 'show',
    failed: 0,
    results: [
      {id: 'services', status: 'extracted', extraction, verification},
      {
        id: 'flags',
        status: 'extracted',
        extraction,
        verificationDiagnostics: [{code: 'RUNNER_ERROR', message: 'flags.rules.yaml is invalid'}],
      },
      {id: 'routes', status: 'extracted', extraction},
    ],
  }
  const subject = {kind: 'push', ref: 'refs/heads/main', revision: repeatedSha('c')}
  const options = {subject, repository: {id: 1, owner: 'o', name: 'r'}, run: {id: 1, attempt: 1}, cli: 'projections 0.0.0', trust: false}
  const {manifest, files} = splitBatch(batch, options)
  assert.equal(validateManifest(manifest), true, JSON.stringify(validateManifest.errors))
  assert.ok(files.has('projections/services.verification.json'))
  assert.deepEqual(manifest.projections[0].verification, {
    path: 'projections/services.verification.json',
    sha256: sha256(files.get('projections/services.verification.json')),
    enforcement: 'fail',
  })
  assert.equal(manifest.projections[1].verification.enforcement, 'fail')
  assert.equal(manifest.projections[2].verification, undefined)
  assert.equal(failedVerifications(manifest), 2)
  const verifications = new Map([['services', verification]])
  const annotations = verificationAnnotations(manifest, verifications)
  assert.deepEqual(annotations, [
    '::error file=.github/projections/services.rules.yaml,title=Rule no-db (services)::`a` uses `b`: `ui` never reaches `db` (no-db).',
    '::error file=.github/projections/services.rules.yaml,title=Rule tidy (services)::The exception at /rules/2/exceptions/0 matches no violation: the debt it recorded is gone, so remove it (projections enforce --record).',
    '::error title=Structural rules of flags::flags.rules.yaml is invalid',
  ])
  const summary = summaryMarkdown(manifest, new Map(), {verifications})
  assert.match(summary, /#### Structural rules/u)
  assert.match(summary, /❌ \x60services\x60: fail, 3 rules/u)
  // A rule nothing violates fails on its stale exception, and says so rather than `pass`.
  assert.match(summary, /\n {2}- ❌ \x60tidy\x60 \(required\): 1 stale exception\n/u)
  assert.match(
    summary,
    /The exception at \x60\/rules\/2\/exceptions\/0\x60 matches no violation: the debt it recorded is gone, so remove it/u,
  )
  assert.match(summary, /❌ \x60flags\x60: the rules couldn't be enforced/u)
})

test("the summary formats the CLI's prose as Markdown: code spans stay code, and the rest can't add markup", async () => {
  const violation = (message, extra = {}) => ({from: 'a', to: 'b', message, evidence: {entities: ['a', 'b'], relationships: []}, ...extra})
  const verification = {
    projection: 'workspace-dependencies',
    rules: {path: '.github/projections/workspace-dependencies.rules.yaml'},
    exceptions: {message: 'Recorded with `cargo-dependencies` 1; re-record them.'},
    results: [
      {
        rule: 'packages-follow-layers',
        level: 'required',
        outcome: 'violation',
        enforcement: 'fail',
        violations: [
          violation("`@acme/ui` depends on `@acme/reports`, which its row doesn't allow (packages-follow-layers).", {
            rejectedBy: {exception: '/rules/0/exceptions/1', why: 'it names `reports` *only* via `build`'},
          }),
          violation('`a \\` b` is <b>not</b> [a link](https://x.invalid) and `unclosed'),
          violation('`a``b \\` [click](https://example.invalid)` next'),
          violation('`@acme/api` depends on `@acme/db` (packages-follow-layers).', {
            exception: '/rules/0/exceptions/0',
            reason: 'Uses `db` *for now*',
          }),
        ],
      },
    ],
  }
  const manifest = {
    subject: {kind: 'push', ref: 'refs/heads/main', revision: repeatedSha('d')},
    run: {id: 1},
    projections: [
      {
        id: 'workspace-dependencies',
        status: 'extracted',
        path: 'projections/workspace-dependencies.json',
        notices: ['Read `package.json` from @octocat'],
        verification: {enforcement: 'fail'},
      },
      {
        id: 'flags',
        status: 'error',
        diagnostics: [{severity: 'error', code: 'RUNNER_ERROR', path: '', message: 'Missing `flags.yaml`'}],
        verification: {enforcement: 'fail', diagnostics: [{message: '`flags.rules.yaml` is invalid'}]},
      },
    ],
  }
  const summary = summaryMarkdown(manifest, new Map(), {verifications: new Map([['workspace-dependencies', verification]])})
  const line = pattern => summary.split('\n').find(text => text.includes(pattern))
  assert.equal(
    line('depends on \x60@\u2060acme/reports'),
    "    - \x60@\u2060acme/ui\x60 depends on \x60@\u2060acme/reports\x60, which its row doesn't allow \\(packages-follow-layers\\). The entry at \x60/rules/0/exceptions/1\x60 matches but doesn't accept it: it names \x60reports\x60 \\*only\\* via \x60build\x60.",
  )
  // A code span holding a backtick gets a longer fence; repository text outside code adds no markup; an unclosed
  // backtick is literal.
  assert.equal(line('is '), '    - \x60\x60a \x60 b\x60\x60 is \\<b\\>not\\</b\\> \\[a link\\]\\(https://x.invalid\\) and \\\x60unclosed')
  // The exception's reason is repository text, not prose: its backticks stay literal.
  assert.equal(
    line('@\u2060acme/db'),
    '  - \x60@\u2060acme/api\x60 depends on \x60@\u2060acme/db\x60 \\(packages-follow-layers\\). (Uses \\\x60db\\\x60 \\*for now\\*)',
  )
  // Adjacent code runs are one span, so a backtick inside one can't close the other and expose a link.
  assert.equal(line('click'), '    - \x60\x60ab \x60 [click](https://example.invalid)\x60\x60 next')
  assert.equal(line('re-record'), '  - Recorded with \x60cargo-dependencies\x60 1; re-record them.')
  assert.equal(line("couldn't be enforced"), "- ❌ \x60flags\x60: the rules couldn't be enforced: \x60flags.rules.yaml\x60 is invalid")
  assert.equal(line('RUNNER_ERROR'), '- \x60RUNNER_ERROR\x60: Missing \x60flags.yaml\x60')
  assert.equal(line('Read '), '> Read \x60package.json\x60 from @\u2060octocat')
  // No code span arrives escaped, which GitHub would show as literal backticks.
  assert.doesNotMatch(summary, /\\\x60@/u)
})

test("the Action reads prose as @githubnext/projections-schemas' proseSpans does", async () => {
  const {proseSpans} = await import('../src/prose.mjs')
  const shared = await import('@githubnext/projections-schemas')
  for (const text of ['plain', '`a` uses `b`', 'a \\` b `c \\\\ d`', '`unclosed', '``', 'trailing \\', '`a` and `b']) {
    assert.deepEqual(proseSpans(text), shared.proseSpans(text), text)
  }
})

test('a violation is annotated on the code the CLI located it at, so it shows in the diff', async () => {
  const {verificationAnnotations} = await import('../src/verification.mjs')
  const violation = (message, location) => ({message, evidence: {entities: [], relationships: []}, ...(location && {location})})
  const document = {
    rules: {path: 'service/.github/projections/api-usage.rules.yaml'},
    results: [
      {
        rule: 'no-okhttp',
        enforcement: 'fail',
        violations: [
          violation('Probe uses okhttp3', {path: 'service/src/main/java/Probe.java', line: 12}),
          violation('Client uses okhttp3', {path: 'service/src/main/java/Client.java'}),
          // Evidence that cites no file of the revision: the CLI records no location, so it stays on the rules file.
          violation('A model uses okhttp3'),
        ],
      },
    ],
  }
  const manifest = {projections: [{id: 'api-usage', verification: {enforcement: 'fail'}}]}
  const verifications = new Map([['api-usage', document]])
  const title = 'title=Rule no-okhttp (api-usage)'
  assert.deepEqual(verificationAnnotations(manifest, verifications), [
    `::error file=service/src/main/java/Probe.java,line=12,${title}::Probe uses okhttp3`,
    `::error file=service/src/main/java/Client.java,${title}::Client uses okhttp3`,
    `::error file=service/.github/projections/api-usage.rules.yaml,${title}::A model uses okhttp3`,
  ])
})

test('the Action reads a verification as @githubnext/projections-schemas does, on documents the rules evaluator made', async () => {
  const action = await import('../src/verification.mjs')
  const shared = await import('@githubnext/projections-schemas')
  const code = text => `\`${text}\``
  const results = Object.values(madeVerifications).flatMap(document => document.results)
  assert.ok(results.some(result => result.movedExceptions.length) && results.some(result => result.looseExceptions.length))
  // Unlike the shared reading, the Action's tolerates a result whose lists are missing.
  assert.deepEqual([action.exceptionFindings({}), action.unexceptedViolations({})], [[], []])
  for (const result of results) {
    assert.deepEqual(action.exceptionFindings(result), shared.exceptionFindings(result), result.rule)
    for (const finding of shared.exceptionFindings(result)) {
      assert.equal(action.exceptionAdvice(finding), shared.exceptionAdvice(finding))
      assert.equal(action.exceptionAdvice(finding, code), shared.exceptionAdvice(finding, code))
    }
    assert.deepEqual(action.unexceptedViolations(result), shared.unexceptedViolations(result))
    assert.equal(action.ruleOutcome(result), shared.ruleOutcome(result), result.rule)
    for (const violation of result.violations) {
      assert.equal(action.rejectionAdvice(violation, code, String), shared.rejectionAdvice(violation, code, String))
    }
  }
})

test('SARIF uploads only when asked, never from a fork, and then replaces the annotations', async () => {
  const {verificationAnnotations} = await import('../src/verification.mjs')
  const pullRequest = owner => ({pull_request: {head: {repo: {full_name: `${owner}/r`}}}})
  assert.equal(uploadsSarif(false, 'push', {}, 'o/r'), false)
  assert.equal(uploadsSarif(true, 'push', {}, 'o/r'), true)
  assert.equal(uploadsSarif(true, 'pull_request', pullRequest('o'), 'o/r'), true)
  assert.equal(uploadsSarif(true, 'pull_request', pullRequest('fork'), 'o/r'), false)

  const verification = structuredClone(madeVerifications.exceptions)
  verification.exceptions.message = 'The exceptions were recorded with another extractor.'
  const located = verification.results[0].violations.find(violation => !violation.exception)
  located.location = {path: 'packages/ui, dashboard/db.ts', line: 3}
  const batch = {
    format: 'projections.batch',
    version: 0,
    operation: 'show',
    failed: 0,
    results: [
      {id: 'services', status: 'extracted', extraction: {format: 'projections.extraction'}, verification},
      {
        id: 'flags',
        status: 'extracted',
        extraction: {format: 'projections.extraction'},
        verificationDiagnostics: [{code: 'RUNNER_ERROR', message: 'invalid'}],
      },
    ],
  }
  const subject = {kind: 'push', ref: 'refs/heads/main', revision: repeatedSha('c')}
  const options = {subject, repository: {id: 1, owner: 'o', name: 'r'}, run: {id: 1, attempt: 1}, cli: 'projections 0.0.0', trust: false}
  const {manifest} = splitBatch(batch, options)
  const verifications = new Map([['services', verification]])
  // A violation is annotated where the CLI located it; the rest stay on the rules file.
  const annotations = verificationAnnotations(manifest, verifications)
  assert.ok(annotations.some(line => line.startsWith('::error file=packages/ui%2C dashboard/db.ts,line=3,title=Rule ui-never-uses-db')))
  assert.ok(annotations.some(line => line.startsWith('::error file=.github/projections/services.rules.yaml,title=Rule ui-never-uses-db')))
  // Uploaded as SARIF, only what SARIF doesn't carry remains.
  assert.deepEqual(verificationAnnotations(manifest, verifications, {sarif: true}), [
    `::warning file=${verification.rules.path},title=Exceptions of services::The exceptions were recorded with another extractor.`,
  ])
})

test('annotations and the summary say to record a moved exception, not remove it, and why an exception rejected a violation', async () => {
  const {verificationAnnotations} = await import('../src/verification.mjs')
  const verification = madeVerifications.exceptions
  const batch = {
    format: 'projections.batch',
    version: 0,
    operation: 'show',
    failed: 0,
    results: [{id: 'services', status: 'extracted', extraction: {format: 'projections.extraction'}, verification}],
  }
  const subject = {kind: 'push', ref: 'refs/heads/main', revision: repeatedSha('c')}
  const options = {subject, repository: {id: 1, owner: 'o', name: 'r'}, run: {id: 1, attempt: 1}, cli: 'projections 0.0.0', trust: false}
  const {manifest} = splitBatch(batch, options)
  const verifications = new Map([['services', verification]])
  const annotations = verificationAnnotations(manifest, verifications)
  const rule = id => annotations.filter(line => line.includes(`title=Rule ${id} (services)`)).map(line => line.split('::').at(-1))
  assert.deepEqual(rule('ui-never-uses-db'), [
    "\x60ui-dashboard\x60 depends \x60db\x60: the rule's \x60from\x60 never reaches the rule's \x60to\x60 (ui-never-uses-db).",
    "\x60ui-reports\x60 depends \x60db\x60: the rule's \x60from\x60 never reaches the rule's \x60to\x60 (ui-never-uses-db). The entry at /rules/0/exceptions/1 matches but doesn't accept it: a relationship of the violation is outside the entry's \x60via\x60.",
    "\x60ui-settings\x60 depends \x60db\x60: the rule's \x60from\x60 never reaches the rule's \x60to\x60 (ui-never-uses-db).",
    'The exception at /rules/0/exceptions/2 matches no violation: the debt it recorded is gone, so remove it (projections enforce --record).',
    'The exception at /rules/0/exceptions/3 names items the extraction declares renamed (ui-old → ui-dashboard); projections enforce --record moves it, keeping its reason.',
  ])
  assert.match(
    rule('no-network')[0],
    /The entry at \/rules\/1\/exceptions\/0 matches but doesn't accept it: 2 violations on \x60api\x60, more than the budget of 1\.$/u,
  )
  assert.deepEqual(rule('few-dependencies'), [
    'The budget at /rules/2/exceptions/0 is above the violations it covers: lower it (projections enforce --record).',
  ])
  const summary = summaryMarkdown(manifest, new Map(), {verifications})
  assert.match(
    summary,
    /The exception at \x60\/rules\/0\/exceptions\/3\x60 names items the extraction declares renamed \(\x60ui-old\x60 → \x60ui-dashboard\x60\); \x60projections enforce --record\x60 moves it/u,
  )
  assert.doesNotMatch(summary, /exceptions\/3\x60 matches no violation/u)
  assert.match(summary, /The entry at \x60\/rules\/0\/exceptions\/1\x60 matches but doesn't accept it/u)
})
