import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {attributionNotices, reversedAttribution, viewAttributionLead, viewNotices} from '../dist/index.js'
import {AttributionLead} from '../dist/ui/index.js'

const cases = JSON.parse(readFileSync(new URL('../../../schemas/fixtures/attribution-notices.json', import.meta.url), 'utf8')).cases
const byId = id => cases.find(item => item.id === id)

test('attribution notices are worded as the CLI words them, for every shared case', () => {
  for (const item of cases) {
    const notices = attributionNotices(item.attribution, item.reviewable)
    assert.equal(notices.lead ?? null, item.lead, item.id)
    assert.equal(notices.note ?? null, item.note, item.id)
  }
})

test("without a review, the lead doesn't count the changes", () => {
  assert.equal(
    attributionNotices(byId('recipe-changed').attribution, undefined).lead,
    "The extractor's configuration changed (`rewrite.yml`): its changes may come from it rather than from the code.",
  )
})

const comparison = (attribution, reviewable) => ({
  mode: 'comparison',
  before: {protocolVersion: 0, schema: 'graph/v0', entities: [], relationships: []},
  after: {protocolVersion: 0, schema: 'graph/v0', entities: [], relationships: []},
  comparison: {protocolVersion: 0, changes: [], steps: []},
  review: {status: 'changed', reviewable, content: reviewable, identity: 0, variation: 0},
  ...(attribution ? {attribution} : {}),
})

test('a view leads with a changed recipe, apart from its notices, even when a saved comparison lists it among them', () => {
  const {attribution, lead} = byId('recipe-changed')
  const projection = {subject: comparison(attribution, 52), notices: [lead, 'Compared saved extractions.']}
  assert.equal(viewAttributionLead(projection), lead)
  assert.deepEqual(viewNotices(projection, false), ['Compared saved extractions.'])
})

test("a view of changed code, or of an extraction, leads with nothing; an unrecorded side's note comes last", () => {
  const code = {subject: comparison(byId('code-changed').attribution, 3), notices: ['A notice.']}
  assert.equal(viewAttributionLead(code), undefined)
  assert.deepEqual(viewNotices(code, false), ['A notice.'])
  const unrecorded = byId('before-unrecorded')
  const old = {subject: comparison(unrecorded.attribution, 52), notices: [unrecorded.note, 'A notice.']}
  assert.equal(viewAttributionLead(old), undefined)
  assert.deepEqual(viewNotices(old, false), ['A notice.', unrecorded.note])
  const extraction = {subject: {mode: 'extraction', extraction: comparison().after}, notices: ['Renderer.', 'A notice.']}
  assert.deepEqual(viewNotices(extraction, true), ['A notice.'])
})

test('the lead draws as a note with a caution sign, its file names as code', () => {
  assert.equal(renderToStaticMarkup(createElement(AttributionLead, {lead: undefined})), '')
  const markup = renderToStaticMarkup(createElement(AttributionLead, {lead: byId('recipe-changed').lead}))
  assert.match(markup, /^<div data-slot="alert" role="note" class="[^"]* ph-attribution" aria-label="Not only the code changed">/u)
  // In the text colour, not the notices' muted one.
  assert.doesNotMatch(markup, /text-muted-foreground/u)
  assert.match(markup, /lucide-triangle-alert/u)
  assert.match(markup, /<code class="ph-code[^"]*">rewrite\.yml<\/code>/u)
  assert.match(markup, /these 52 changes may come from it rather than from the code\./u)
})

test("a saved comparison's lead is shown once, whatever count it was worded with, and swapped", () => {
  const {attribution, lead} = byId('recipe-changed')
  const unreviewed = {...comparison(attribution, 0), review: undefined}
  assert.deepEqual(viewNotices({subject: unreviewed, notices: [lead, 'A notice.']}, false), ['A notice.'])
  const added = byId('recipe-added')
  const swapped = comparison(reversedAttribution(added.attribution), 4)
  assert.match(viewAttributionLead({subject: swapped}), /\x60rewrite\.yml\x60 removed/u)
  assert.deepEqual(viewNotices({subject: swapped, notices: [added.lead, 'A notice.']}, false), ['A notice.'])
})
