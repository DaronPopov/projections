import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {ViewNotices} from '../dist/view/notices.js'

const cases = JSON.parse(readFileSync(new URL('../../../schemas/fixtures/attribution-notices.json', import.meta.url), 'utf8')).cases
const byId = id => cases.find(item => item.id === id)
const extraction = {protocolVersion: 0, schema: 'graph/v0', entities: [], relationships: []}

/** The notices above a comparison's stage, with `attribution` and the comparison's own `notices`. */
function notices(id, own) {
  const {attribution, reviewable} = byId(id)
  const subject = {
    mode: 'comparison',
    before: extraction,
    after: extraction,
    comparison: {protocolVersion: 0, changes: [], steps: []},
    review: {status: 'changed', reviewable, content: reviewable, identity: 0, variation: 0},
    attribution,
  }
  const projection = {subject, notices: own, renderer: undefined}
  return renderToStaticMarkup(createElement(ViewNotices, {projection, props: {}, view: 'table'}))
}

test('a changed recipe leads as a warning, once, before the other notices', () => {
  const {lead} = byId('recipe-changed')
  const markup = notices('recipe-changed', [lead, 'Compared saved extractions.'])
  const at = markup.indexOf('phv-attribution')
  assert.ok(at >= 0 && at < markup.indexOf('Compared saved extractions.'), markup)
  assert.match(markup, /data-severity="warning"/u)
  assert.match(markup, /Not only the code changed/u)
  assert.equal(markup.split('these 52 changes').length, 2, 'said once')
})

test('changed code leads with nothing', () => {
  assert.doesNotMatch(notices('code-changed', ['A notice.']), /phv-attribution|data-severity="warning"/u)
})
