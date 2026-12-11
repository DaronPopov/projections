import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {cutAtBreak, cutChange, cutKeepingEnd, diffCardText, relationshipFieldLines, relationshipLines} from '../dist/index.js'
import {Chip, SvgValueChange, ValueChange, ValueMark} from '../dist/react.js'
import {plain} from './markup.mjs'

const html = node => renderToStaticMarkup(node)
const marked = /data-projections-changed-value=""/u

test('a long value is cut at a word or identifier boundary, never inside a word', () => {
  assert.equal(cutAtBreak('short', 10), 'short')
  assert.equal(cutAtBreak('orders.fulfillment.coordinator', 22), 'orders.fulfillment.…')
  assert.equal(cutAtBreak('OrderFulfillmentCoordinatorService', 20), 'OrderFulfillment…')
  assert.equal(cutAtBreak('supercalifragilistic', 8), 'superca…', 'a first word longer than the room is cut inside itself')
})

test('a name cut past its lines keeps its end, where names that share a start differ', () => {
  assert.equal(cutKeepingEnd('short', 10), 'short')
  // Both the start and the end are whole words, and the end takes up to two thirds of the room.
  assert.equal(cutKeepingEnd('Refresh upcoming and missing episodes', 26), 'Refresh…missing episodes')
  assert.equal(cutKeepingEnd('Refresh upcoming and missing series', 26), 'Refresh…missing series')
  assert.equal(cutKeepingEnd('Microsoft.Extensions.DependencyInjection.Abstractions', 24), 'Microsoft.…Abstractions')
  // An end longer than its share of the room: one long word is cut at its end, as `wrapText` cuts one.
  assert.equal(cutKeepingEnd('x'.repeat(30), 10), `${'x'.repeat(9)}…`)
  assert.ok(cutKeepingEnd('Refresh upcoming and missing episodes', 26).length <= 26)
})

test("a change's two long values start where they first differ when what they share would hide it", () => {
  const before = 'add-labels max 3, only bug, enhancement, question, documentation'
  const after = `${before}, priority`
  assert.deepEqual(cutChange(before, after, 30), ['…documentation', '…documentation, priority'])
  assert.deepEqual(cutChange('1.2.3', '1.2.4', 30), ['1.2.3', '1.2.4'], 'short values stay whole')
  const [was, now] = cutChange('a completely different sentence about cats', 'another sentence entirely, about dogs', 20)
  assert.ok(was.endsWith('…') && now.endsWith('…') && !was.startsWith('…'), 'values that differ from the start keep it')
})

test("a change's side that starts past what both share is an excerpt, which the wrap-before-cut check passes by", () => {
  const before = 'add-labels max 3, only bug, enhancement, question, documentation'
  const after = `${before}, priority`
  const excerpts = props =>
    html(createElement(ValueChange, {before, after, limit: 30, ...props})).match(/data-projections-excerpt=""/gu) ?? []
  for (const props of [{}, {variant: 'text'}, {variant: 'text', font: 'code'}]) {
    assert.equal(excerpts(props).length, 2, JSON.stringify(props))
  }
  // A value cut only at its end is no excerpt: its ellipsis hides text, not a start both share.
  assert.doesNotMatch(html(createElement(ValueChange, {before: `x ${before}`, after: 'y', limit: 30})), /data-projections-excerpt/u)
})

test('a value change marks what it draws as a changed value, cut to its limit with the whole in its tooltip', () => {
  const long = 'postgres://reporting-replica.internal.example.com:5432/analytics'
  const markup = html(createElement(ValueChange, {before: 'postgres://primary.internal.example.com/app', after: long, limit: 32}))
  assert.match(markup, marked)
  assert.ok(markup.includes(`title="${long}"`), 'the tooltip has the whole value')
  assert.ok(!plain(markup).includes(long), 'the whole value is left to the tooltip')
  assert.match(html(createElement(ValueChange, {before: 'a', after: 'b', variant: 'text'})), marked)
  assert.equal(plain(html(createElement(ValueChange, {before: long, after: 'x', limit: false}))).includes(long), true)
})

test('a cut value long enough to be set whole keeps the whole value in every tooltip, never the cut', () => {
  const long = 'abcdefghijklmnopqrstuvwx'
  const titles = props =>
    [...html(createElement(ValueChange, {limit: 16, ...props})).matchAll(/title="([^"]*)"/gu)].map(([, title]) => title)
  for (const props of [
    {before: [long], after: []},
    {before: [long], after: [], variant: 'text'},
    {before: long, after: 'x'},
    {before: long, after: 'x', variant: 'text'},
  ]) {
    const found = titles(props)
    assert.ok(found.length > 1, 'the value and its long segment both have a tooltip')
    assert.deepEqual(new Set(found), new Set([long]), JSON.stringify(props))
  }
})

test("a list's change shows the members it gained and lost by name, not the two lists whole", () => {
  const markup = html(createElement(ValueChange, {before: ['checkout', 'upload-artifact'], after: ['checkout', 'cache'], variant: 'text'}))
  assert.match(markup, /data-members=""/u)
  assert.match(markup, /<del class="pk-value-mark" data-change="removed" data-projections-changed-value="">/u)
  assert.equal(plain(markup), 'removed −upload-artifactadded +cache')
  // Members worked out already (a field line's) are drawn the same way.
  const given = html(createElement(ValueChange, {before: '[…]', after: '[…]', members: {added: ['b'], removed: []}}))
  assert.equal(plain(given), 'added b')
  // A list whose members only moved shows whole.
  assert.equal(plain(html(createElement(ValueChange, {before: ['a', 'b'], after: ['b', 'a'], variant: 'text'}))), 'was a, b→, now b, a')
})

test('a member a list gains or loses is marked as what changed; a changed member without its old value is not', () => {
  assert.match(html(createElement(ValueMark, {change: 'added', children: 'cache'})), marked)
  assert.doesNotMatch(html(createElement(ValueMark, {change: 'modified', children: 'cache'})), marked)
  assert.match(html(createElement(Chip, {label: 'cache', change: 'removed'})), marked)
  const svg = html(createElement('svg', null, createElement(SvgValueChange, {before: '~> 1.2', after: '~> 1.4', x: 0, y: 0})))
  assert.match(svg, marked)
})

test("a modified relationship's changes show on the card it points to, a label repeating a field left to it", () => {
  const relationship = (version, label) => ({
    id: 'checkout->ledger',
    kind: 'requires',
    from: 'checkout',
    to: 'ledger',
    label,
    data: {version},
  })
  const row = {id: 'checkout->ledger', status: 'modified', before: relationship('2.3.1', '2.3.1'), after: relationship('2.4.0', '2.4.0')}
  assert.deepEqual(relationshipLines(row), [{key: 'version', before: '2.3.1', after: '2.4.0'}])
  const entity = (id, label) => ({id, kind: 'module', label})
  const model = {
    entities: [
      {id: 'checkout', status: 'unchanged', before: entity('checkout', 'checkout'), after: entity('checkout', 'checkout')},
      {id: 'ledger', status: 'unchanged', before: entity('ledger', 'ledger-client'), after: entity('ledger', 'ledger-client')},
    ],
    relationships: [row, {...row, id: 'moved', after: {...row.after, to: 'checkout'}}],
    entityRow: {
      before: new Map([
        ['checkout', 'checkout'],
        ['ledger', 'ledger'],
      ]),
      after: new Map([
        ['checkout', 'checkout'],
        ['ledger', 'ledger'],
      ]),
    },
  }
  const lines = relationshipFieldLines(model)
  assert.deepEqual([...lines.keys()], ['ledger'], 'a relationship whose ends changed is drawn as its routes instead')
  assert.deepEqual(lines.get('ledger'), [{key: '← checkout version', before: '2.3.1', after: '2.4.0', of: ['checkout->ledger']}])
  // An end renamed within its row (a declared rename) hasn't moved: the change is still a line.
  const renamed = {...row, id: 'renamed', before: {...row.before, to: 'ledger-old'}}
  const renaming = {
    ...model,
    relationships: [renamed],
    entityRow: {...model.entityRow, before: new Map([...model.entityRow.before, ['ledger-old', 'ledger']])},
  }
  assert.deepEqual(
    relationshipFieldLines(renaming)
      .get('ledger')
      ?.map(line => line.of),
    [['renamed']],
  )
})

test("a relationship's change that the card's detail already shows marks the detail rather than repeating it", () => {
  const package_ = version => ({id: 'react', kind: 'package', label: 'react', data: {version}})
  const card = diffCardText({
    before: package_('18.3.1'),
    after: package_('19.1.0'),
    kind: {text: 'Package'},
    detail: entity => entity.data.version,
    fields: [{key: '← web resolved', before: '18.3.1', after: '19.1.0', of: ['web->react']}],
  })
  assert.equal(card.lines.filter(line => line.className === 'node-field-key').length, 0)
  assert.deepEqual(
    card.lines.filter(line => line.className === 'node-detail').map(line => line.of),
    [['react', 'web->react']],
    'the detail shows the change of the card and of the relationship',
  )
})

test('two values differing inside one long word are excerpted where they differ', () => {
  const before = `https://packages.example.com/${'a'.repeat(60)}1`
  const after = `https://packages.example.com/${'a'.repeat(60)}2`
  const [was, now] = cutChange(before, after, 48)
  assert.notEqual(was, now)
  assert.ok(was.length <= 48 && now.length <= 48)
  assert.ok(was.endsWith('1') && now.endsWith('2'))
})

test('lists that read alike show as JSON, and a relationship data field named like its kind is its own line', () => {
  assert.equal(plain(html(createElement(ValueChange, {before: [1], after: ['1'], variant: 'text'}))), 'was [1]→, now [&quot;1&quot;]')
  const relationship = data => ({id: 'r', kind: 'calls', from: 'a', to: 'b', data})
  const row = {id: 'r', status: 'modified', before: relationship({kind: 'sync'}), after: relationship({kind: 'async'})}
  assert.deepEqual(relationshipLines(row), [{key: 'data.kind', before: 'sync', after: 'async'}])
})

test('a cut keeps where two values differ in sight, and list members cut alike are cut apart', () => {
  const long = 'a'.repeat(48)
  const [was, now] = cutChange(long, `${long}b`, 48)
  assert.ok(now.includes('b'), `${was} / ${now}`)
  const [, appended] = cutChange('include, ', `include, ${'x'.repeat(60)}`, 48)
  assert.match(appended, /x/u)
  const name = 'a'.repeat(60)
  const markup = plain(html(createElement(ValueChange, {before: [`${name}1`], after: [`${name}2`], variant: 'text'})))
  assert.match(markup, /1/u)
  assert.match(markup, /2/u)
})

test('list members cut alike are told apart however many share their start', () => {
  const [p, tail] = ['a'.repeat(60), 'a'.repeat(60)]
  const markup = html(createElement(ValueChange, {before: [`${p}0${tail}`], after: [`${p}1${tail}`, `${p}1${tail}x`], variant: 'text'}))
  const shown = [...markup.matchAll(/<ins[^>]*>(.*?)<\/ins>/gu)].map(match => plain(match[1]))
  assert.equal(shown.length, 2)
  assert.notEqual(shown[0], shown[1], shown.join(' / '))
})

test('values that would read alike are written as JSON, so the line still shows the change', () => {
  const relationship = data => ({id: 'r', kind: 'uses', from: 'a', to: 'b', data})
  const row = {id: 'r', status: 'modified', before: relationship({optional: false}), after: relationship({optional: 'false'})}
  assert.deepEqual(relationshipLines(row), [{key: 'optional', before: 'false', after: '"false"'}])
})
