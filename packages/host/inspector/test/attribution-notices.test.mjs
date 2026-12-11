import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {reversedAttribution} from '@githubnext/projections-host'
import {viewNotices} from '../dist/ui/app/projection-status.js'

const cases = JSON.parse(readFileSync(new URL('../../../schemas/fixtures/attribution-notices.json', import.meta.url), 'utf8')).cases
const byId = id => cases.find(item => item.id === id)
const extraction = {protocolVersion: 0, schema: 'graph/v0', entities: [], relationships: []}
const subject = (attribution, reviewable) => ({
  mode: 'comparison',
  before: extraction,
  after: extraction,
  comparison: {protocolVersion: 0, changes: [], steps: []},
  review: {status: 'changed', reviewable, content: reviewable, identity: 0, variation: 0},
  attribution,
})

test("the notices an agent reads lead with the attribution, file names and all, even on an agent's page", () => {
  const {attribution, reviewable, lead} = byId('recipe-changed')
  for (const viewer of [false, true]) {
    const notices = viewNotices({
      reported: ['A notice.'],
      shownBefore: undefined,
      shownAfter: undefined,
      viewer,
      subject: subject(attribution, reviewable),
    })
    assert.deepEqual(notices, [lead, 'A notice.'], String(viewer))
  }
})

test("a saved comparison's own attribution notices give way to the shown pair's, swapped or counted differently", () => {
  const {attribution, lead} = byId('recipe-added')
  const shown = subject(reversedAttribution(attribution), 4)
  const notices = viewNotices({reported: [lead, 'A notice.'], shownBefore: undefined, shownAfter: undefined, viewer: false, subject: shown})
  assert.deepEqual(notices, [
    "The extractor's configuration changed (`rewrite.yml` removed): these 4 changes may come from it rather than from the code.",
    'A notice.',
  ])
  const unrecorded = byId('before-unrecorded')
  const old = viewNotices({
    reported: [unrecorded.note],
    shownBefore: undefined,
    shownAfter: undefined,
    viewer: false,
    subject: subject(unrecorded.attribution, 1),
  })
  assert.deepEqual(old, [unrecorded.note])
})
