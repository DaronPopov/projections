import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {createNativeEngine} from '@githubnext/projections-engine/native'
import {comparisonModel, extractionModel, stepEmphasis} from '@githubnext/projections-renderer-kit'
import {compatibilityOf} from '../node_modules/.cache/test/compatibility.js'
import {
  changesFirst,
  comparisonNames,
  comparisonRows,
  dataChanges,
  declarationNoun,
  limitEntries,
  limitScope,
  qualifiedNames,
  readableId,
  revisionRows,
} from '../node_modules/.cache/test/model.js'
import {
  overloadChanges,
  signatureLayout,
  signatureOverloads,
  signatureSegments,
  signatureTokens,
} from '../node_modules/.cache/test/signature.js'
import {ApiView} from '../node_modules/.cache/test/view.js'
import {plain} from '../../kit/test/markup.mjs'

const noop = () => undefined

const engine = createNativeEngine()
const api = entities => ({protocolVersion: 0, schema: 'api/v0', entities, relationships: []})
const declaration = (id, signature, kind = 'function') => ({id, kind, label: id, data: {signature}})

const before = api([
  declaration('greet', 'greet(): string'),
  declaration('parse', 'parse(text: string): Node'),
  declaration('legacy', 'legacy(): void'),
  declaration('stable', 'stable(): void'),
])
const after = api([
  declaration('greet', 'greet(name: string): string'),
  declaration('parse', 'tokenize(input: Buffer): Token[]'),
  declaration('added', 'added(): void'),
  declaration('stable', 'stable(): void'),
])
const fixture = name => JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), 'utf8'))

async function comparison(a = before, b = after) {
  return comparisonModel(a, b, await engine.compare(a, b))
}

const props = (model, {comparing = true, diff = false, progress = 1, highlighting = 1} = {}) => ({
  init: {},
  model,
  comparing,
  diff,
  comparisonMode: diff ? 'diff' : comparing ? 'side-by-side' : undefined,
  progress,
  highlighting,
  direction: 1,
  schedule: [],
  rendererName: 'api',
  selectedId: null,
  hoveredId: null,
  emphasis: stepEmphasis([], progress, comparing ? highlighting : 0),
  onSelect: noop,
  onOpen: noop,
  reportSteps: noop,
  controls: {},
  declareControls: noop,
  onAction: () => noop,
  options: {},
  viewport: undefined,
  reducedMotion: false,
  locale: 'en',
})
const render = p => renderToStaticMarkup(createElement(ApiView, p))
/** Each row's markup, by data-entity-id. */
const footer = '<div class="pk-change-footer api-declaration-footer" data-change-footer=""></div>'
/** A row's footer status text: the word per part (icons carry no text), empty for an unchanged row. */
const statusOf = body =>
  plain(/<div class="pk-change-footer api-declaration-footer" data-change-footer="">(.*?)<\/div>/u.exec(body)?.[1] ?? '')
const rowsOf = markup =>
  Object.fromEntries(
    [...markup.matchAll(/<section [^>]*data-entity-id="([^"]+)"[^>]*>(.*?)<\/section>/gu)].map(([, id, body]) => [id, body]),
  )

test('segments merge two signatures, removals before the additions that replace them', () => {
  assert.deepEqual(signatureSegments('hello(): string', 'hello(name: string): string'), [
    {text: 'hello(', kind: 'same'},
    {text: 'name: string', kind: 'added'},
    {text: '): string', kind: 'same'},
  ])
  assert.deepEqual(signatureSegments('f(a: A): void', 'f(b: A): void'), [
    {text: 'f(', kind: 'same'},
    {text: 'a', kind: 'removed'},
    {text: 'b', kind: 'added'},
    {text: ': A): void', kind: 'same'},
  ])
  const segments = signatureSegments('f(a: A): void', 'f(b: A): void')
  assert.deepEqual(
    signatureTokens(segments, 'before')
      .map(token => token.text)
      .join(''),
    'f(a: A): void',
  )
  assert.deepEqual(
    signatureTokens(segments, 'after').filter(token => token.changed),
    [{text: 'b', changed: true}],
  )
  const huge = signatureSegments('a '.repeat(1000), 'b '.repeat(1000))
  assert.deepEqual(huge, [
    {text: 'a '.repeat(1000), kind: 'removed'},
    {text: 'b '.repeat(1000), kind: 'added'},
  ])
})

test('a mostly surviving signature reads inline; a rewritten one splits into removed and added lines', () => {
  assert.equal(signatureLayout(signatureSegments('class Client', 'class Client implements AsyncDisposable')), 'inline')
  assert.equal(
    signatureLayout(signatureSegments('parse(source: string): Document', 'parse(source: string, options?: Options): Document')),
    'inline',
  )
  assert.equal(signatureLayout(signatureSegments('parse(text: string): Node', 'tokenize(input: Buffer): Token[]')), 'split')
  assert.equal(signatureLayout(signatureSegments('a '.repeat(1000), 'b '.repeat(1000))), 'split')
})

/** A method with thirty overloads, one per hook name, each taking that hook's handler. */
const hooks = Array.from({length: 30}, (_, index) => `hook${index}`)
const overload = (name, handler = `Handler<"${name}", { a: A; b: B }>`) => `"addHook"(name: "${name}", hook: ${handler}): Instance`
const addHook = (handlerOf = () => undefined) => hooks.map(name => overload(name, handlerOf(name))).join('; ')

test('overloads split where `; ` stands outside brackets and quotes', () => {
  assert.deepEqual(signatureOverloads('f(a: A): R; f(b: { x; y }): R'), ['f(a: A): R', 'f(b: { x; y }): R'])
  assert.deepEqual(signatureOverloads('g(cb: (x: X) => void): "a; b"'), ['g(cb: (x: X) => void): "a; b"'])
  assert.deepEqual(signatureOverloads('h(a: A; b'), ['h(a: A; b'])
  assert.equal(signatureOverloads(addHook()).length, 30)
})

test('a one-token change to one of thirty overloads marks only that token; an added overload is added whole', () => {
  // So long a signature is too long to compare token by token: overload by overload, only the changed one is.
  const was = addHook(),
    now = addHook(name => (name === 'hook12' ? 'Handler<"hook12", { a: A; b: C }>' : undefined))
  const changes = overloadChanges(was, now)
  assert.deepEqual(
    changes.map(change => change.kind),
    hooks.map(name => (name === 'hook12' ? 'changed' : 'same')),
  )
  const changed = changes.find(change => change.kind === 'changed')
  assert.deepEqual(
    changed.segments.filter(segment => segment.kind !== 'same'),
    [
      {text: 'B', kind: 'removed'},
      {text: 'C', kind: 'added'},
    ],
  )
  const segments = signatureSegments(was, now)
  assert.equal(signatureLayout(segments), 'inline')
  assert.deepEqual(
    segments.filter(segment => segment.kind !== 'same'),
    [
      {text: 'B', kind: 'removed'},
      {text: 'C', kind: 'added'},
    ],
  )
  assert.equal(
    signatureTokens(segments, 'before')
      .map(token => token.text)
      .join(''),
    was,
  )
  assert.equal(
    signatureTokens(segments, 'after')
      .map(token => token.text)
      .join(''),
    now,
  )
  // An overload added between two others is one added overload, its separator with it.
  const gained = [
    ...hooks.slice(0, 5).map(name => overload(name)),
    overload('extra', 'Disposable'),
    ...hooks.slice(5).map(name => overload(name)),
  ].join('; ')
  const added = signatureSegments(was, gained).filter(segment => segment.kind !== 'same')
  assert.deepEqual(added, [{text: `; ${overload('extra', 'Disposable')}`, kind: 'added'}])
  // Overloads alike in under half their tokens are one removed and one added.
  const rewritten = overloadChanges('f(a: A): R; g(): S', 'f(a: A): R; zzz(q: Q, r: R2): T')
  assert.deepEqual(
    rewritten.map(change => change.kind),
    ['same', 'removed', 'added'],
  )
})

test('in the diff a changed overloaded signature shows each changed overload, the unchanged ones counted in place', async () => {
  const one = signature => api([declaration('addHook', signature, 'method')])
  const now = addHook(name => (name === 'hook12' ? 'Handler<"hook12", { a: A; b: C }>' : undefined))
  const model = await comparison(one(addHook()), one(now))
  const row = rowsOf(render(props(model, {diff: true}))).addHook
  const visible = row.replace(/<p class="sr-only">.*?<\/p>/u, '')
  assert.deepEqual(
    [...visible.matchAll(/<(del|ins)[^>]*>([^<]*)</gu)].map(([, tag, text]) => `${tag}:${text}`),
    ['del:B', 'ins:C'],
  )
  assert.deepEqual(
    [...plain(visible).matchAll(/\d+ unchanged overloads?/gu)].map(([text]) => text),
    ['12 unchanged overloads', '17 unchanged overloads'],
  )
  // Side by side, each pane marks only that overload.
  const pane = progress => rowsOf(render(props(model, {progress, highlighting: 1}))).addHook
  for (const [progress, tag, text] of [
    [0, 'removed', 'B'],
    [1, 'added', 'C'],
  ]) {
    const body = pane(progress)
    assert.equal(body.split(`api-signature pk-label ${tag}`).length - 1, 1, `${tag}: one marked line`)
    assert.deepEqual(
      [...body.matchAll(/<mark>([^<]*)<\/mark>/gu)].map(([, marked]) => marked),
      [text],
    )
  }
})

test('rows: each revision in its own ID order, and the diff lists every declaration once', async () => {
  const model = await comparison()
  const ids = rows => rows.map(row => row.id)
  assert.deepEqual(
    revisionRows(model, 'before').map(row => row.before.id),
    [...before.entities.map(e => e.id)].toSorted(),
  )
  assert.deepEqual(
    revisionRows(model, 'after').map(row => row.after.id),
    [...after.entities.map(e => e.id)].toSorted(),
  )
  assert.deepEqual(ids(comparisonRows(model)), ['added', 'greet', 'legacy', 'parse', 'stable'])
})

test('the diff renders every change with its status footer and signature diff, and unchanged rows plain', async () => {
  const model = await comparison()
  const rows = rowsOf(render(props(model, {diff: true})))
  assert.deepEqual(Object.keys(rows).toSorted(), ['added', 'greet', 'legacy', 'parse', 'stable'])
  assert.equal(statusOf(rows.added), 'Added')
  assert.match(
    rows.added,
    /class="api-signature pk-label added" data-change-hue="added" data-projections-identifier=""><span class="api-line-mark pk-label" aria-hidden="true">\+<\/span>added\(\): void/u,
  )
  assert.equal(statusOf(rows.legacy), 'Removed')
  assert.match(
    rows.legacy,
    /class="api-signature pk-label removed" data-change-hue="removed" data-projections-identifier=""><span class="api-line-mark pk-label" aria-hidden="true">−<\/span>legacy\(\): void/u,
  )
  assert.equal(statusOf(rows.greet), 'Modified')
  assert.match(
    rows.greet,
    /<pre class="api-signature pk-label" data-projections-identifier=""><span>greet\(<\/span><ins data-change-hue="added">name: string<\/ins><span>\): string<\/span><\/pre>/u,
  )
  assert.match(rows.greet, /Signature changed from “greet\(\): string” to “greet\(name: string\): string”/u)
  // A rewritten signature splits into a removed line above an added one.
  assert.match(
    rows.parse,
    /class="api-signature pk-label removed" data-change-hue="removed" data-projections-identifier="">.*>parse\(text: string\): Node<\/pre><pre class="api-signature pk-label added" data-change-hue="added" data-projections-identifier="">.*>tokenize\(input: Buffer\): Token\[\]<\/pre>/u,
  )
  assert.ok(!rows.stable.includes('pk-status') && !rows.stable.includes('<del') && !rows.stable.includes('<ins'))
  // The unchanged row still reserves its footer, so every row has the same rhythm.
  assert.ok(rows.stable.endsWith(footer))
  assert.match(rows.stable, /<pre class="api-signature pk-label" data-projections-identifier="">stable\(\): void<\/pre>/u)
})

test('a renamed declaration shows its previous label and its renamed signature', async () => {
  const model = await comparison(fixture('http-client-v1'), fixture('http-client-v2'))
  const rows = rowsOf(render(props(model, {diff: true})))
  assert.ok(!('fetchJson' in rows))
  assert.equal(statusOf(rows.getJson), 'RenamedModified')
  assert.match(
    rows.getJson,
    /Previously <\/span><span data-projections-identifier="" class="pk-identifier pk-truncate" title="fetchJson"><del>fetchJson<\/del><\/span>/u,
  )
  assert.match(rows.getJson, /<del data-change-hue="removed">fetchJson<\/del><ins data-change-hue="added">getJson<\/ins>/u)
  // Side-by-side, the before pane names it as the before revision did, under its row ID.
  assert.match(rowsOf(render(props(model, {progress: 0, highlighting: 0}))).getJson, />fetchJson<\/button>/u)
})

test('names, IDs and signatures are marked as code identifiers; status sits in the row footer, not beside the name', async () => {
  const model = await comparison(fixture('http-client-v1'), fixture('http-client-v2'))
  const rows = rowsOf(render(props(model, {diff: true})))
  assert.match(
    rows.getJson,
    /<span class="api-declaration-head">.*<button [^>]*class="entity-link pk-truncate" data-projections-identifier="" title="getJson"[^>]*>getJson<\/button><\/span>/u,
  )
  assert.match(
    rows.getJson,
    /<div class="pk-change-footer api-declaration-footer" data-change-footer=""><span class="pk-status-text"[^>]*><span class="pk-status-part renamed"/u,
  )
  assert.doesNotMatch(rows.getJson, /class="pk-status[^"]*" data-projections-identifier/u)
  assert.match(
    rows['ClientOptions.retries'],
    /data-projections-identifier="" title="ClientOptions.retries"[^>]*>ClientOptions.retries<\/button>/u,
  )
  for (const body of Object.values(rows)) {
    for (const pre of body.match(/<pre [^>]*>/gu)) assert.match(pre, /data-projections-identifier=""/u)
  }
  const nested = render(props(await comparison(member('headers'), member('header')), {diff: true}))
  assert.match(nested, /<code class="semantic-id" data-projections-identifier="">/u)
})

function member(name) {
  return {
    protocolVersion: 0,
    schema: 'api/v0',
    entities: [
      {...declaration('ts-api:(root):.:Response', 'interface Response', 'interface'), label: 'Response'},
      {...declaration(`ts-api%3A(root)%3A.%3AResponse:instance:${name}`, `"${name}": string`, 'member'), label: name},
    ],
    relationships: [
      {id: `contains:${name}`, kind: 'contains', from: 'ts-api:(root):.:Response', to: `ts-api%3A(root)%3A.%3AResponse:instance:${name}`},
    ],
  }
}

test('a nested declaration is named as code spells it, not by its encoded ID', async () => {
  const model = await comparison(member('headers'), member('headers'))
  const html = render(props(model, {diff: true}))
  assert.match(html, /<code class="semantic-id"[^>]*>Response\.headers<\/code>/u)
  assert.doesNotMatch(plain(html), /%3A/u)
  // A top-level declaration's name is its label, so no second line repeats it.
  assert.equal(html.match(/class="semantic-id"/gu).length, 1)
})

test('a label that spells its container path is not prefixed with it again', () => {
  const contains = (from, to) => ({id: `${from}>${to}`, kind: 'contains', from, to})
  const names = qualifiedNames({
    ...api([
      {...declaration('cli', 'specify'), label: 'specify'},
      {...declaration('bundle', 'specify bundle'), label: 'specify bundle'},
      {...declaration('add', 'specify bundle add'), label: 'specify bundle add'},
      {...declaration('Response', 'class Response'), label: 'Response'},
      {...declaration('headers', 'headers: Headers'), label: 'headers'},
      {...declaration('ResponseInit', 'type ResponseInit'), label: 'ResponseInit'},
      {...declaration('Wide', 'const Response\u{10400}'), label: 'Response\u{10400}'},
      {...declaration('Accent', 'const Response\u0301'), label: 'Response\u0301'},
    ]),
    relationships: [
      contains('cli', 'bundle'),
      contains('bundle', 'add'),
      contains('Response', 'headers'),
      contains('Response', 'ResponseInit'),
      contains('Response', 'Wide'),
      contains('Response', 'Accent'),
    ],
  })
  assert.equal(names.get('add'), 'specify bundle add')
  assert.equal(names.get('bundle'), 'specify bundle')
  assert.equal(names.get('headers'), 'Response.headers')
  assert.equal(names.get('ResponseInit'), 'Response.ResponseInit', 'a longer identifier is not a path')
  assert.equal(names.get('Wide'), 'Response.Response\u{10400}', 'nor is one continuing with a supplementary-plane letter')
  assert.equal(names.get('Accent'), 'Response.Response\u0301', 'or a combining mark')
})

test('qualified names fall back to the decoded ID where two declarations would share one', () => {
  const names = qualifiedNames(
    api([
      {...declaration('ts-api:(root):.:use', 'use(): void'), label: 'use'},
      {...declaration('ts-api:(root):.%2Fvanilla:use', 'use(): void'), label: 'use'},
    ]),
  )
  assert.deepEqual([...names.values()], ['ts-api:(root):.:use', 'ts-api:(root):./vanilla:use'])
  assert.equal(readableId('a%3Ab%3A%253Ac'), 'a:b::c')
})

test('an unchanged row in the diff is drawn exactly as an unchanged comparison draws it', async () => {
  const same = await comparison(after, after)
  const model = await comparison()
  assert.equal(rowsOf(render(props(model, {diff: true}))).stable, rowsOf(render(props(same, {diff: true}))).stable)
})

test('without highlighting the diff keeps its content and footers and drops only the emphasis and status words', async () => {
  const model = await comparison()
  const on = render(props(model, {diff: true}))
  const off = render(props(model, {diff: true, highlighting: 0}))
  assert.match(on, /data-highlighting="on"/u)
  assert.doesNotMatch(off, /pk-status-text/u)
  assert.equal(
    off,
    on
      .replace('data-highlighting="on"', 'data-highlighting="off"')
      .replaceAll(/<span class="pk-status-text".*?<\/span><\/span><\/div>/gu, '</div>'),
  )
})

test('side-by-side panes list each revision; with highlighting each marks its side of the changes', async () => {
  const model = await comparison()
  const alone = extraction => render(props(extractionModel(extraction), {comparing: false, highlighting: 0}))
  const pane = (progress, highlighting) => render(props(model, {progress, highlighting}))
  // Without highlighting, each pane is its revision alone (selection IDs aside), its rows reserving empty footers.
  assert.equal(pane(0, 0).replaceAll(footer, ''), alone(before))
  assert.equal(pane(1, 0).replaceAll(footer, ''), alone(after))
  assert.equal(pane(0, 0).split(footer).length - 1, before.entities.length)
  const start = rowsOf(pane(0, 1)),
    end = rowsOf(pane(1, 1))
  assert.ok(!('added' in start) && !('legacy' in end))
  assert.equal(statusOf(start.legacy), 'Removed')
  assert.equal(statusOf(end.added), 'Added')
  assert.match(start.legacy, /class="api-signature pk-label removed"/u)
  assert.match(end.added, /class="api-signature pk-label added"/u)
  assert.match(
    start.greet,
    /class="api-signature pk-label removed" data-change-hue="removed" data-projections-identifier="">.*<span>greet\(<\/span><span>\): string<\/span>/u,
  )
  assert.match(
    end.greet,
    /class="api-signature pk-label added" data-change-hue="added" data-projections-identifier="">.*<mark>name: string<\/mark>/u,
  )
  assert.ok(!start.parse.includes('<mark'), 'a rewrite is not marked run by run')
  assert.ok(!start.stable.includes('pk-status') && !end.stable.includes('<mark'))
})

test('text is never inserted as HTML', async () => {
  const hostile = api([declaration('x', 'x(): <script>a</script>')])
  const changed = api([declaration('x', 'x(y: number): <script>b</script>')])
  const markup = render(props(await comparison(hostile, changed), {diff: true}))
  assert.ok(markup.includes('&lt;script&gt;'))
  assert.ok(!markup.includes('<script>'))
})

test('more than 500 declarations show a notice', () => {
  const many = api(Array.from({length: 520}, (_, index) => declaration(`d${String(index).padStart(3, '0')}`, `d${index}(): void`)))
  const markup = render(props(extractionModel(many), {comparing: false, highlighting: 0}))
  assert.match(markup, /Showing 500 of 520 declarations/u)
  assert.equal(markup.match(/data-entity-id=/gu).length, 500)
})

/** The default comparison classified as the api-compatibility comparator would. */
const compatibility = {
  version: 0,
  ecosystem: 'typescript',
  rules: 'Test rules',
  counts: {breaking: 2, additive: 2, compatible: 0, unknown: 0},
  changes: {
    legacy: {level: 'breaking', reason: '`legacy` was removed', findings: []},
    parse: {level: 'breaking', kinds: ['binary', 'source'], reason: 'Parameter `text` no longer accepts `string`', findings: []},
    added: {level: 'additive', reason: '`added` was added', findings: []},
    greet: {level: 'additive', reason: 'Optional parameter `name` was added', findings: []},
  },
  notices: ['One revision lacks `data.contract`.'],
}
async function classified(options = {}, metadata = {compatibility}) {
  const model = await comparison()
  return {...props(model, options), init: {mode: 'comparison', comparison: {metadata}}}
}
const compatibilityOfRow = body => plain(/<span class="api-compatibility [a-z]+"[^>]*>(.*?)<\/span><\/div>/u.exec(body)?.[1] ?? '')

test('a classified diff keeps its notices, lists breaking changes first and states each level with its reason', async () => {
  const markup = render(await classified({diff: true}))
  // The host's summary bar counts the levels (see summary.test.mjs); the view draws no summary line of its own.
  assert.doesNotMatch(markup, /api-compatibility-counts|2 breaking|Test rules/u)
  assert.match(
    markup,
    /^<div class="api-view pk-stage"[^>]*><div class="api-panel pk-frame" data-projections-content=""><div class="api-compatibility-notices" data-projections-content="">/u,
  )
  const rows = rowsOf(markup)
  assert.deepEqual(Object.keys(rows), ['legacy', 'parse', 'added', 'greet', 'stable'])
  assert.equal(compatibilityOfRow(rows.legacy), 'Breaking')
  // Titles and assistive text take plain text: the code markers are dropped.
  assert.match(rows.legacy, /data-compatibility="breaking"[^>]*title="legacy was removed"/u)
  // The rules name and notices are prose with inline code too.
  assert.match(
    markup,
    /<p class="api-compatibility-notice">One revision lacks <code class="pk-code" data-projections-identifier="">data.contract<\/code>.<\/p>/u,
  )
  assert.ok(!markup.includes('`'), 'no code marker is ever shown')
  assert.equal(compatibilityOfRow(rows.added), 'Additive')
  assert.match(
    rows.parse,
    /<p class="api-compatibility-reason" data-compatibility="breaking" style="visibility:visible;opacity:1" aria-hidden="false">Binary and source: Parameter <code class="pk-code" data-projections-identifier="">text<\/code> no longer accepts <code class="pk-code" data-projections-identifier="">string<\/code><\/p>/u,
  )
  // Change status keeps its own fixed cell before the compatibility.
  assert.match(
    rows.legacy,
    /<div class="pk-change-footer api-declaration-footer" data-change-footer=""><span class="pk-status-text api-change-status"/u,
  )
  assert.ok(!rows.stable.includes('api-compatibility'))
  // An unchanged row's footer is exactly the kit's empty footer.
  assert.ok(rows.stable.endsWith(footer))
})

test('without highlighting a classified diff keeps every reserved line and drops the levels', async () => {
  const off = rowsOf(render(await classified({diff: true, highlighting: 0})))
  assert.equal(compatibilityOfRow(off.legacy), '')
  assert.match(
    off.legacy,
    /<p class="api-compatibility-reason" data-compatibility="breaking" style="visibility:hidden;opacity:0" aria-hidden="true">/u,
  )
})

test('breaking only lists the breaking changes, in both modes', async () => {
  const options = {diff: true, controls: {breakingOnly: true}}
  const diff = rowsOf(render({...(await classified({diff: true})), controls: {breakingOnly: true}}))
  assert.deepEqual(Object.keys(diff), ['legacy', 'parse'])
  const pane = rowsOf(render({...(await classified({progress: 0})), controls: {breakingOnly: true}}))
  assert.deepEqual(Object.keys(pane), ['legacy', 'parse'])
  const none = render({
    ...(await classified({diff: true}, {compatibility: {...compatibility, changes: {added: compatibility.changes.added}}})),
    controls: options.controls,
  })
  assert.match(none, /No breaking changes/u)
})

test('side by side, the level reads its reason to assistive technology instead of a reason line', async () => {
  const rows = rowsOf(render(await classified({progress: 0})))
  assert.match(rows.legacy, /data-icon="breaking" aria-hidden="true"><\/span>Breaking<span class="sr-only">: legacy was removed<\/span>/u)
  assert.ok(!rows.legacy.includes('api-compatibility-reason'))
  // At the endpoint without highlighting, nothing is stated.
  assert.ok(!rowsOf(render(await classified({progress: 0, highlighting: 0}))).legacy.includes('api-compatibility '))
})

test('a classification that is missing or malformed is ignored', () => {
  assert.equal(compatibilityOf(undefined), undefined)
  assert.equal(compatibilityOf({compatibility: {version: 1, changes: {}}}), undefined)
  const parsed = compatibilityOf({
    compatibility: {version: 0, changes: {a: {level: 'fatal', reason: 'x'}, b: {level: 'breaking', reason: 'y', kinds: [1, 'source']}}},
  })
  assert.deepEqual([...parsed.changes], [['b', {level: 'breaking', kinds: ['source'], reason: 'y'}]])
  assert.equal(parsed.counts.breaking, 1)
})

test('a diff with more rows than fit lists its changes first, each group in its order', () => {
  const rows = [
    {id: 'a', status: 'unchanged'},
    {id: 'b', status: 'modified'},
    {id: 'c', status: 'unchanged'},
    {id: 'd', status: 'added'},
  ]
  assert.deepEqual(
    changesFirst(rows, 3).map(row => row.id),
    ['b', 'd', 'a', 'c'],
  )
  assert.deepEqual(
    changesFirst(rows, 4).map(row => row.id),
    ['a', 'b', 'c', 'd'],
  )
})

test('under the Changes scope the limit counts the declarations drawn, changes before their context', () => {
  const rows = ['a', 'b', 'c', 'd', 'e'].map(id => ({id}))
  const scope = {changes: new Set(['d', 'e']), context: new Set(['a', 'c']), shown: new Set(['a', 'c', 'd', 'e'])}
  assert.equal(limitScope(scope, rows, 4), scope)
  const limited = limitScope(scope, rows, 3)
  assert.deepEqual([...limited.shown].toSorted(), ['a', 'd', 'e'])
  assert.deepEqual([...limited.changes].toSorted(), ['d', 'e'])
  assert.deepEqual([...limited.context], ['a'])
})

test('the declaration limit counts what is drawn: declarations outside folds and an opened run, never more', () => {
  const item = id => ({type: 'item', item: id})
  const entries = [item('a'), {type: 'fold', key: 'b', items: ['b', 'c', 'd'], open: true}, item('b'), item('c'), item('d'), item('e')]
  const limited = limitEntries(entries, 3)
  assert.deepEqual(
    limited.entries.map(entry => (entry.type === 'item' ? entry.item : `fold ${entry.key}`)),
    ['a', 'fold b', 'b', 'c'],
  )
  assert.equal(limited.drawn, 3)
  assert.equal(limited.total, 5)
  assert.equal(limitEntries(entries, 10).entries.length, entries.length)
})

test('a name shared in one revision is the readable ID in both, so it does not read as a rename', async () => {
  const use = (id, signature) => ({...declaration(id, signature), label: 'use'})
  const search = {...declaration('tool:search', 'search(): void'), label: 'search'}
  const a = api([use('ts-api:(root):.:use', 'use(): void'), use('ts-api:(root):.%2Fvanilla:use', 'use(): void'), search])
  const b = api([use('ts-api:(root):.:use', 'use(force: boolean): void'), {...search, data: {signature: 'search(query: string): void'}}])
  const names = comparisonNames({before: a, after: b})
  assert.equal(names.before.get('ts-api:(root):.:use'), 'ts-api:(root):.:use')
  assert.equal(names.after.get('ts-api:(root):.:use'), 'ts-api:(root):.:use')
  // A name no other declaration has is its label, in both revisions, and the row shows no ID.
  assert.equal(names.before.get('tool:search'), 'search')
  assert.equal(names.after.get('tool:search'), 'search')
  const rows = rowsOf(render(props(await comparison(a, b), {diff: true})))
  assert.doesNotMatch(rows['tool:search'], /class="semantic-id"/u)
  const row = rows['ts-api:(root):.:use']
  assert.match(row, /class="semantic-id"/u)
  assert.doesNotMatch(row, /<del>ts-api/u, 'no struck-through name')
})

test('a modified declaration shows what changed besides its signature', async () => {
  const tool = (description, attributes, signature = 'search(query: string)') => ({
    ...declaration('search', signature),
    data: {signature, description, contract: {declaration: 'function', term: 'function', visibility: 'public', attributes}},
  })
  assert.deepEqual(dataChanges(tool('Finds code', []), tool('Finds code and issues', ['Obsolete'])), [
    {path: 'contract.attributes', before: [], after: ['Obsolete']},
    {path: 'description', before: 'Finds code', after: 'Finds code and issues'},
  ])
  // The signature diff shows a changed signature's contract; other fields still list.
  assert.deepEqual(dataChanges(tool('Finds code', []), tool('Finds all code', ['Obsolete'], 'search(query: string, limit: number)')), [
    {path: 'description', before: 'Finds code', after: 'Finds all code'},
  ])
  const row = rowsOf(
    render(props(await comparison(api([tool('Finds code', [])]), api([tool('Finds code and issues', [])])), {diff: true})),
  ).search
  assert.match(plain(row), /description.*Finds code.*Finds code and issues/u)
  // The values are parts of the row's change (`data-change-hue`), not changed items (`data-change`). A changed item
  // inside the row would make the kit draw the row as one holding changes, its Modified status muted.
  assert.match(row, /<del class="pk-value-mark" data-change-hue="removed">/u)
  assert.doesNotMatch(row, /data-change="/u)
  const same = rowsOf(render(props(await comparison(api([tool('Finds code', [])]), api([tool('Finds code', [])])), {diff: true}))).search
  assert.doesNotMatch(same, /api-data-changes/u, 'an unchanged row lists nothing more')
  // Null and empty values still read; the facts fade with the row's emphasis.
  const cleared = await comparison(api([tool('Finds code', ['Obsolete'])]), api([tool(null, [])]))
  const text = plain(rowsOf(render(props(cleared, {diff: true}))).search)
  assert.match(text, /contract\.attributes.*Obsolete.*\[\]/u, text)
  assert.match(text, /description.*Finds code.*null/u, text)
  assert.match(rowsOf(render(props(cleared, {diff: true, highlighting: 0}))).search, /--emphasis:0/u)
  // A row the comparison calls unchanged (its values within a volatile tolerance) lists nothing, whatever its data.
  const model = await comparison(api([tool('Finds code', [])]), api([tool('Finds code and issues', [])]))
  const unchanged = {...model, entities: model.entities.map(change => ({...change, status: 'unchanged'}))}
  assert.doesNotMatch(rowsOf(render(props(unchanged, {diff: true}))).search, /api-data-changes/u)
})

test("folds and notices name declarations with the definition's noun for their kind", () => {
  const kinds = {function: {noun: {singular: 'tool', plural: 'tools'}}}
  const fn = declaration('a', 'a()'),
    type = declaration('T', 'type T', 'type')
  assert.equal(declarationNoun([fn, fn], kinds, 2), 'tools')
  assert.equal(declarationNoun([fn], kinds, 1), 'tool')
  assert.equal(declarationNoun([fn, type], kinds, 2), 'declarations', 'kinds with different nouns')
  assert.equal(declarationNoun([fn, fn], undefined, 2), 'declarations')
  const method = declaration('m', 'm()', 'method')
  const same = {...kinds, method: {noun: {singular: 'tool', plural: 'tools'}}}
  assert.equal(declarationNoun([fn, method], same, 2), 'tools', 'kinds naming the same noun separately')
})
