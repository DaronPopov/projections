// Checks what the Action produced for fixture.mjs's pull request: by default both projections extracted from the
// checked-out commit; with --compare, both compared and changed as the pull request changes them. When snapshots were
// rendered, it checks a light and a dark PNG of the one asked for.
//
//   node packages/integrations/github-action/test/e2e/verify.mjs [--compare] MANIFEST [SNAPSHOTS_DIRECTORY]
import assert from 'node:assert/strict'
import {readFileSync, readdirSync} from 'node:fs'
import path from 'node:path'

const parameters = process.argv.slice(2)
const compare = parameters[0] === '--compare'
const [manifestPath, snapshots] = compare ? parameters.slice(1) : parameters
if (!manifestPath) throw new Error('Usage: verify.mjs [--compare] MANIFEST [SNAPSHOTS_DIRECTORY]')
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
assert.equal(manifest.subject.kind, 'pull-request')
// A projecting run names the commit it checked out; a comparing one, the merge base.
assert.equal(typeof (compare ? manifest.subject.mergeBase : manifest.subject.revision), 'string', JSON.stringify(manifest.subject))
const expected = compare ? 'changed' : 'extracted'
assert.deepEqual(
  manifest.projections.map(({id, status}) => ({id, status})),
  [
    {id: 'services', status: expected},
    {id: 'teams', status: expected},
  ],
  JSON.stringify(manifest.projections),
)
const document = id => readFileSync(path.join(path.dirname(manifestPath), 'projections', `${id}.json`), 'utf8')
assert.match(document('teams'), /team:zeta/u, 'the Python extractor saw the added team')
if (compare) assert.match(document('services'), /service:payments/u, 'the Node extractor saw the retired service')
else {
  assert.doesNotMatch(document('services'), /service:payments/u, 'the Node extractor saw the checkout, without the retired service')
  assert.equal(JSON.parse(document('teams')).provenance.execution.source, 'local-in-place', 'the checkout was extracted in place')
}
if (snapshots) {
  const images = readdirSync(snapshots).filter(file => file.endsWith('.png'))
  assert.ok(images.length >= 2 && images.every(file => file.startsWith('teams')), images.join(', '))
  for (const scheme of ['light', 'dark']) {
    assert.ok(
      images.some(file => file.includes(scheme)),
      `a ${scheme} snapshot: ${images.join(', ')}`,
    )
  }
}
console.log(
  `The Action ${compare ? 'compared' : 'projected'} ${manifest.projections.length} projections${snapshots ? ' and rendered their snapshots' : ''}`,
)
