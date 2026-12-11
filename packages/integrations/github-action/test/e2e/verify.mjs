// Checks what the Action produced for fixture.mjs's pull request: both projections of the merge commit extracted as the
// pull request leaves them, the one whose build outputs nothing produced reported as not produced (which
// fail-on-error doesn't count), and, when snapshots were rendered, a light and a dark PNG of the one asked for.
//
// It also checks the invariant that a CI job projects only the commit it checked out (AGENTS.md#invariants): on a
// depth-1 checkout of the merge commit alone, the Action projected that commit and nothing else, and left the checkout
// as it found it, without fetching a commit or adding a ref.
//
//   node packages/integrations/github-action/test/e2e/verify.mjs MANIFEST CHECKOUT SHA [SNAPSHOTS_DIRECTORY]
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {readFileSync, readdirSync} from 'node:fs'
import path from 'node:path'

const [manifestPath, checkout, sha, snapshots] = process.argv.slice(2)
if (!manifestPath || !checkout || !sha) throw new Error('Usage: verify.mjs MANIFEST CHECKOUT SHA [SNAPSHOTS_DIRECTORY]')
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
assert.equal(manifest.subject.kind, 'pull-request')
assert.equal(manifest.subject.revision, sha, 'the merge commit the job checked out is the projected revision')

// The checkout still holds that commit alone: the Action fetched nothing and made no ref.
const git = (...args) => execFileSync('git', args, {cwd: checkout, encoding: 'utf8'}).trim()
assert.equal(git('rev-parse', '--is-shallow-repository'), 'true')
assert.deepEqual(git('rev-list', '--all').split('\n'), [sha], 'no other commit was fetched')
assert.equal(git('for-each-ref'), '', 'no ref was made')
assert.equal(git('remote'), '', 'no remote was added')
// Every commit the manifest names is that commit, but for the event's base and head, which it records as metadata and
// which aren't in the checkout to project.
const commits = new Set()
const collectCommits = value => {
  if (typeof value === 'string' && /^[0-9a-f]{40}$/u.test(value)) commits.add(value)
  else if (value && typeof value === 'object') for (const item of Object.values(value)) collectCommits(item)
}
collectCommits({...manifest, subject: {...manifest.subject, base: undefined, head: undefined}})
assert.deepEqual([...commits], [sha], 'the manifest names only the projected commit')
assert.deepEqual(
  manifest.projections.map(({id, status}) => ({id, status})),
  [
    {id: 'services', status: 'extracted'},
    {id: 'tables', status: 'not-produced'},
    {id: 'teams', status: 'extracted'},
  ],
  JSON.stringify(manifest.projections),
)
assert.equal(manifest.projections[1].diagnostics[0].code, 'BUILD_OUTPUTS_UNAVAILABLE')
const document = id => readFileSync(path.join(path.dirname(manifestPath), 'projections', `${id}.json`), 'utf8')
const extraction = id => JSON.parse(document(id))
for (const id of ['services', 'teams']) assert.equal(extraction(id).provenance.revision.commit, manifest.subject.revision, id)
assert.match(document('teams'), /team:zeta/u, 'the Python extractor saw the added team')
assert.doesNotMatch(document('services'), /service:payments/u, 'the Node extractor saw the retired service gone')
assert.match(document('services'), /service:orders/u)
if (snapshots) {
  const images = readdirSync(snapshots).filter(file => file.endsWith('.png'))
  assert.deepEqual(images.toSorted(), ['teams.dark.png', 'teams.light.png'])
}
console.log(`The Action projected ${manifest.projections.length} projections${snapshots ? ' and rendered their snapshots' : ''}`)
