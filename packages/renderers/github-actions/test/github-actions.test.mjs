import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {createNativeEngine} from '@githubnext/projections-engine/native'
import {comparisonModel, extractionModel, stepEmphasis} from '@githubnext/projections-renderer-kit'
import {summaryCountText} from '@githubnext/projections-renderer-sdk/presentation'
import {matrixView} from '../node_modules/.cache/test/grid.js'
import {asText, entries, jobData, mergeOrder} from '../node_modules/.cache/test/model.js'
import {workflowFacts} from '../node_modules/.cache/test/summary.js'
import {JobCard} from '../node_modules/.cache/test/job.js'
import {TriggerCard} from '../node_modules/.cache/test/trigger.js'
import {straighten} from '../node_modules/.cache/test/straighten.js'
import {changesFirst} from '../node_modules/.cache/test/order.js'

const engine = createNativeEngine()
const fixture = name =>
  JSON.parse(readFileSync(new URL(`../../../extractors/github-actions-jobs/tests/fixtures/${name}.expected.json`, import.meta.url), 'utf8'))
const entity = (extraction, id) => extraction.entities.find(item => item.id === id)
const job = (extraction, id) => jobData(entity(extraction, `job:${id}`))
const texts = axis => axis?.values.map(value => `${value.text}:${value.mark}`)

test('lists merge in After order, keeping what only Before had after its neighbour', () => {
  assert.deepEqual(mergeOrder(['a', 'b', 'c'], ['a', 'c', 'd']), ['a', 'b', 'c', 'd'])
  const marked = entries(
    [
      {key: 'push', text: '1'},
      {key: 'schedule', text: '1'},
    ],
    [
      {key: 'push', text: '2'},
      {key: 'pull_request', text: '1'},
    ],
    'diff',
  )
  assert.deepEqual(
    marked.map(entry => `${entry.key}:${entry.mark}`),
    ['push:modified', 'schedule:removed', 'pull_request:added'],
  )
  assert.deepEqual(
    entries([{key: 'a', text: 'old'}], [{key: 'a', text: 'new'}], 'before').map(entry => entry.text),
    ['old'],
  )
})

test('a two-dimensional matrix is a grid of named runs, its runner down the rows', () => {
  const build = job(fixture('matrix/after'), 'build')
  const view = matrixView(build, build, 'after')
  assert.equal(view.kind, 'grid')
  assert.equal(view.rows.key, 'os')
  assert.equal(view.rows.runner, true)
  assert.equal(view.columns.key, 'compiler')
  assert.equal(view.panels.length, 1)
  // Each run's row and column say all that tells it apart: its cell says nothing more.
  assert.deepEqual(
    view.panels[0].rows.map(row => row.cells.map(item => item.cell.label)),
    [
      ['', ''],
      ['', ''],
      ['', ''],
    ],
  )
  assert.equal(view.panels[0].rows[1].cells[0].cell.name, 'Build on macos-15 for 10.0 TransparentCompiler')
  // The runner is the row: no cell repeats it.
  assert.equal(view.panels[0].rows[0].cells[0].cell.runner, undefined)
  assert.deepEqual(
    view.constants.map(entry => `${entry.key}=${entry.text}`),
    ['label=10.0', 'runtime=10.x'],
  )
  assert.deepEqual(
    view.policy.map(entry => entry.text),
    ['fail-fast off'],
  )
  assert.deepEqual(view.count, {after: 6})
})

test('a dimension that drops values reads as columns leaving, in every grid', () => {
  const before = job(fixture('matrix/before'), 'build')
  const after = job(fixture('matrix/after'), 'build')
  const view = matrixView(before, after, 'diff')
  assert.equal(view.rows.key, 'os')
  // runtime had three values, compiler two: runtime goes across, compiler makes a grid each.
  assert.equal(view.columns.key, 'runtime')
  assert.deepEqual(texts(view.columns), ['8.x:removed', '9.x:removed', '10.x:unchanged'])
  assert.equal(view.panels.length, 2)
  const marks = view.panels[0].rows.map(row => row.cells.map(item => item.cell.mark))
  assert.deepEqual(marks, [
    ['removed', 'removed', 'unchanged'],
    ['removed', 'removed', 'unchanged'],
    ['removed', 'removed', 'unchanged'],
  ])
  assert.equal(view.panels[0].rows[0].cells[0].cell.label, '8.0')
  assert.deepEqual(view.count, {before: 18, after: 6})
  // label was a run's own before and every run's now: not new.
  assert.equal(view.constants.find(entry => entry.key === 'label').mark, 'unchanged')
  // Each pane lays out only its own revision, as it would with nothing to compare: After has one runtime, so its
  // grid goes across compilers.
  assert.deepEqual(texts(matrixView(before, after, 'after').columns), ['TransparentCompiler:unchanged', 'BackgroundCompiler:unchanged'])
  assert.equal(matrixView(before, after, 'before').columns.values.length, 3)
})

test('a dimension added makes the old runs a column of their own, and excluded runs leave gaps', () => {
  const before = job(fixture('pipeline/before'), 'test')
  const after = job(fixture('pipeline/after'), 'test')
  const view = matrixView(before, after, 'diff')
  assert.equal(view.rows.key, 'shard')
  assert.deepEqual(texts(view.columns), ['—:removed', '20:added', '22:added'])
  const lastRow = view.panels[0].rows[3].cells.map(item => item.cell)
  assert.equal(lastRow[0].mark, 'removed')
  // shard 4 on node 20 is excluded.
  assert.equal(lastRow[1], null)
  assert.equal(lastRow[2].label, '')
})

test('a matrix only a run can know stays an expression, never guessed', () => {
  const build = job(fixture('pipeline/after'), 'build')
  const view = matrixView(build, build, 'after')
  assert.equal(view.kind, 'unknown')
  assert.equal(view.expression, `target: ${'$'}{{ fromJSON(needs.plan.outputs.targets) }}`)
  assert.deepEqual(view.policy, [])
})

test('cards say what starts the workflow, what each job runs on and uses, and its runs', () => {
  const extraction = fixture('matrix/after')
  const model = extractionModel(extraction)
  const props = {
    init: {mode: 'extraction', extraction},
    model,
    comparing: false,
    diff: false,
    progress: 1,
    emphasis: stepEmphasis([], 1, 0),
    selectedId: null,
    onSelect: () => undefined,
    controls: {},
  }
  const frame = {props, side: 'after', comparing: false, strength: () => 0}
  const row = id => model.entities.find(item => item.id === id)
  const trigger = renderToStaticMarkup(createElement(TriggerCard, {row: row('trigger:on'), frame}))
  assert.match(trigger, /Build and test/u)
  assert.match(trigger, /not paths/u)
  assert.match(trigger, /nightly/u)
  const build = renderToStaticMarkup(createElement(JobCard, {row: row('job:build'), frame}))
  assert.match(build, /Matrix job/u)
  assert.match(build, /40 min/u)
  assert.match(build, /each run&#x27;s os/u)
  assert.match(build, /actions\/setup-dotnet<span class="gha-quiet">@v5<\/span><span class="gha-quiet"> ×2<\/span>/u)
  assert.match(build, /6 runs/u)
  assert.match(build, /title="Build on macos-15 for 10.0 TransparentCompiler"/u)
  // The name only a run can spell is shown as its pattern, the matrix values as placeholders.
  assert.match(build, /class="pk-slot"[^>]*>os</u)
})

test('the summary counts the runs the matrices start', async () => {
  const before = fixture('matrix/before')
  const after = fixture('matrix/after')
  const model = comparisonModel(before, after, await engine.compare(before, after))
  const [fact] = workflowFacts({model})
  assert.equal(summaryCountText(fact.count, fact.noun), '7 runs')
  assert.deepEqual(fact.ids, ['job:build'])
  // build's matrix is known only when it runs: there is no total to give.
  assert.deepEqual(workflowFacts({model: extractionModel(fixture('pipeline/before'))}), [])
})

test('a job that gains a matrix shows every run arriving, and one that loses it every run leaving', () => {
  const build = job(fixture('matrix/after'), 'build')
  const {matrix, ...plain} = build
  assert.ok(matrix)
  const gained = matrixView(plain, build, 'diff')
  assert.deepEqual(
    gained.panels[0].rows.flatMap(row => row.cells.map(item => item.cell.mark)),
    Array.from({length: 6}, () => 'added'),
  )
  assert.deepEqual(gained.count, {after: 6})
  const lost = matrixView(build, plain, 'diff')
  assert.deepEqual(
    lost.panels[0].rows.flatMap(row => row.cells.map(item => item.cell.mark)),
    Array.from({length: 6}, () => 'removed'),
  )
  assert.equal(matrixView(build, plain, 'after'), undefined)
})

test('renamed dimensions never multiply into a vast grid: the runs are listed instead', () => {
  const matrix = prefix => ({
    dimensions: Array.from({length: 8}, (_, at) => ({key: `${prefix}${at}`, values: ['0', '1']})),
    named: [],
    runs: Array.from({length: 256}, (_, n) => ({
      values: Object.fromEntries(Array.from({length: 8}, (__, bit) => [`${prefix}${bit}`, String((n >> bit) & 1)])),
      added: false,
    })),
  })
  const declared = prefix => ({runsOn: [], services: [], actions: [], commands: 0, matrix: matrix(prefix)})
  const started = performance.now()
  const view = matrixView(declared('a'), declared('b'), 'diff')
  assert.ok(performance.now() - started < 2000, 'bounded')
  assert.equal(view.panels.length, 0)
  assert.equal(view.extra.length, 512)
})

test('runs at one place in the grid (a repeated value) are all listed instead', () => {
  const runs = ['20', '20', '22'].map(node => ({values: {node}, added: false}))
  const declared = {
    runsOn: [],
    services: [],
    actions: [],
    commands: 0,
    matrix: {dimensions: [{key: 'node', values: ['20', '20', '22']}], named: [], runs},
  }
  const view = matrixView(declared, declared, 'after')
  assert.equal(view.panels.length, 0)
  assert.equal(view.extra.length, 3)
})

test('a matrix only a run knows keeps both revisions’ expressions', () => {
  const [a, b] = ['a', 'b'].map(name => `$${'{'}{ fromJSON(${name}) }}`)
  const declared = expression => ({runsOn: [], services: [], actions: [], commands: 0, matrix: {dimensions: [], named: [], expression}})
  const view = matrixView(declared(a), declared(b), 'diff')
  assert.equal(view.kind, 'unknown')
  assert.equal(view.before, a)
  assert.equal(view.after, b)
})

test('an include or exclude only a run can match leaves the runs unknown', () => {
  const unresolved = `include: os: $${'{'}{ inputs.os }}`
  const declared = {
    runsOn: [],
    services: [],
    actions: [],
    commands: 0,
    matrix: jobData({data: {matrix: {dimensions: [{key: 'os', values: ['ubuntu-latest']}], unresolved}}}).matrix,
  }
  const view = matrixView(declared, declared, 'after')
  assert.equal(view.kind, 'unknown')
  assert.equal(view.expression, unresolved)
})

/** A diff of the matrix fixture with its push filters replaced, and the frame that draws it. */
async function diffFrame(push, highlighting = 1) {
  const revision = filters => {
    const extraction = structuredClone(fixture('matrix/after'))
    const trigger = entity(extraction, 'trigger:on')
    trigger.data.events = trigger.data.events.map(event => (event.event === 'push' ? {...event, filters} : event))
    return extraction
  }
  const before = revision(push.before)
  const after = revision(push.after)
  const model = comparisonModel(before, after, await engine.compare(before, after))
  const props = {
    model,
    comparing: true,
    diff: true,
    progress: 1,
    highlighting,
    emphasis: () => highlighting,
    selectedId: null,
    onSelect: () => undefined,
    controls: {},
  }
  return {model, frame: {props, side: 'diff', comparing: true, strength: () => highlighting}}
}

test('filters keep every pattern in order: a repeated one can leave, and a reordered list reads as old and new', async () => {
  const {model, frame} = await diffFrame({
    before: [
      {key: 'branches', values: ['main', 'nightly']},
      {key: 'paths', values: ['src/**', '!src/tests/**', 'src/**']},
    ],
    after: [
      {key: 'branches', values: ['nightly', 'main']},
      {key: 'paths', values: ['src/**', '!src/tests/**']},
    ],
  })
  const row = model.entities.find(item => item.id === 'trigger:on')
  const markup = renderToStaticMarkup(createElement(TriggerCard, {row, frame}))
  const marked = tag =>
    [...markup.matchAll(new RegExp(`<${tag} class="pk-value-mark"[^>]*>.*?<code[^>]*>([^<]*)</code>`, 'gu'))].map(match => match[1])
  assert.deepEqual(marked('del'), ['main', 'nightly', 'src/**'])
  assert.deepEqual(marked('ins'), ['nightly', 'main'])
})

test('with highlighting off the diff still marks a change, its hue faded to neutral', async () => {
  const {model, frame} = await diffFrame(
    {before: [{key: 'branches', values: ['main']}], after: [{key: 'branches', values: ['main', 'next']}]},
    0,
  )
  const row = model.entities.find(item => item.id === 'trigger:on')
  const markup = renderToStaticMarkup(createElement(TriggerCard, {row, frame}))
  assert.match(
    markup,
    /<ul class="pk-value-list"[^>]*style="--emphasis:0"><li class="pk-value-item">.*?<ins class="pk-value-mark" data-change="added">/u,
  )
})

test('a matrix diff says in words which runs and values leave', async () => {
  const before = fixture('matrix/before')
  const after = fixture('matrix/after')
  const model = comparisonModel(before, after, await engine.compare(before, after))
  const props = {
    model,
    comparing: true,
    diff: true,
    progress: 1,
    highlighting: 1,
    emphasis: () => 1,
    selectedId: null,
    onSelect: () => undefined,
    controls: {},
  }
  const frame = {props, side: 'diff', comparing: true, strength: () => 1}
  const markup = renderToStaticMarkup(createElement(JobCard, {row: model.entities.find(item => item.id === 'job:build'), frame}))
  assert.match(
    markup,
    /<th scope="col"><span class="pk-matrix-value pk-region" data-change="removed"><span class="pk-label pk-diff-text" data-projections-identifier=""><span class="sr-only">Removed: <\/span>/u,
  )
  assert.match(
    markup,
    /<span class="pk-matrix-cell pk-region"[^>]* data-change="removed">(?:<span class="pk-matrix-content.*?<\/span>)?<span class="sr-only">Removed: /u,
  )
})

/** A laid-out graph: a trigger over job `a` (the arrow's end at 200, off the trigger's middle), and `b` beside it. */
function jogging(b) {
  const points = new Map([['trigger', {x: 300, y: 40}], ['a', {x: 200, y: 200}], ...(b ? [['b', b]] : [])])
  const sizes = new Map([
    ['trigger', {width: 120, height: 60}],
    ['a', {width: 300, height: 100}],
    ['b', {width: 120, height: 60}],
  ])
  const route = [
    {x: 300, y: 70},
    {x: 300, y: 110},
    {x: 200, y: 110},
    {x: 200, y: 150},
  ]
  const layout = {points, routes: new Map([['t', route]]), shared: new Set(), junctions: [], width: 500, height: 300}
  return {layout, sizes, edges: [{id: 't', from: 'trigger', to: 'a'}]}
}

test('a card with one arrow slides into line with its other end, and the arrow runs straight', () => {
  const {layout, sizes, edges} = jogging()
  const out = straighten(layout, edges, sizes)
  assert.deepEqual(out.points.get('trigger'), {x: 200, y: 40})
  assert.deepEqual(
    out.routes.get('t').map(point => point.x),
    [200, 200, 200, 200],
  )
  // Two cards competing for one place: whichever edge comes first in ID order wins, whatever the input order.
  const competing = jogging({x: 420, y: 40})
  competing.sizes.set('b', {width: 120, height: 60})
  competing.layout.routes.set('s', [
    {x: 420, y: 70},
    {x: 420, y: 110},
    {x: 220, y: 110},
    {x: 220, y: 150},
  ])
  const both = [...competing.edges, {id: 's', from: 'b', to: 'c'}]
  competing.sizes.set('c', {width: 10, height: 10})
  competing.layout.points.set('c', {x: 220, y: 155})
  const places = [both, both.toReversed()].map(order => {
    const placed = straighten(competing.layout, order, competing.sizes)
    return [placed.points.get('trigger'), placed.points.get('b')]
  })
  assert.deepEqual(places[0], places[1])
  // The layout is shared: the original is untouched.
  assert.deepEqual(layout.points.get('trigger'), {x: 300, y: 40})
})

test('a card stays put where sliding would crowd a neighbour in its row or leave the drawing', () => {
  const crowded = jogging({x: 90, y: 40})
  for (const {layout, sizes, edges} of [crowded, {...jogging(), layout: {...jogging().layout, width: 250}}]) {
    const out = straighten(layout, edges, sizes)
    assert.deepEqual(out.points.get('trigger'), {x: 300, y: 40})
    assert.equal(out.routes.get('t'), layout.routes.get('t'))
  }
  // A card that has more than one arrow, or an arrow sharing a junction, isn't moved either.
  const shared = jogging()
  shared.layout.shared.add('t')
  assert.deepEqual(straighten(shared.layout, shared.edges, shared.sizes).points.get('trigger'), {x: 300, y: 40})
  // An unrelated arrow running down through where the card would go.
  const crossed = jogging()
  crossed.layout.routes.set('v', [
    {x: 180, y: 0},
    {x: 180, y: 20},
    {x: 180, y: 60},
    {x: 180, y: 80},
  ])
  crossed.edges.push({id: 'v', from: 'x', to: 'y'})
  assert.deepEqual(straighten(crossed.layout, crossed.edges, crossed.sizes).points.get('trigger'), {x: 300, y: 40})
  // A card between the two ends that the straight arrow would run through.
  const between = jogging({x: 200, y: 115})
  between.sizes.set('b', {width: 40, height: 10})
  assert.deepEqual(straighten(between.layout, between.edges, between.sizes).points.get('trigger'), {x: 300, y: 40})
  // An arrow crossing the straight one between the cards, and one running along it before turning away.
  for (const route of [
    [
      {x: 150, y: 110},
      {x: 180, y: 110},
      {x: 220, y: 110},
      {x: 250, y: 110},
    ],
    [
      {x: 200, y: 80},
      {x: 200, y: 110},
      {x: 230, y: 120},
      {x: 260, y: 140},
    ],
  ]) {
    const along = jogging()
    along.layout.routes.set('w', route)
    along.edges.push({id: 'w', from: 'x', to: 'y'})
    assert.deepEqual(straighten(along.layout, along.edges, along.sizes).points.get('trigger'), {x: 300, y: 40})
  }
  // An unrelated arrow crossing near the straight one's end, just beyond the card's clearance, also blocks it.
  const unrelated = jogging()
  unrelated.layout.routes.set('w', [
    {x: 150, y: 79},
    {x: 180, y: 79},
    {x: 220, y: 79},
    {x: 250, y: 79},
  ])
  unrelated.edges.push({id: 'w', from: 'x', to: 'y'})
  assert.deepEqual(straighten(unrelated.layout, unrelated.edges, unrelated.sizes).points.get('trigger'), {x: 300, y: 40})
  // Another arrow meeting the straight one only where both reach job a still lets the trigger slide.
  const meeting = jogging()
  meeting.layout.routes.set('w', [
    {x: 120, y: 120},
    {x: 160, y: 130},
    {x: 195, y: 140},
    {x: 200, y: 150},
  ])
  meeting.edges.push({id: 'w', from: 'x', to: 'a'})
  assert.deepEqual(straighten(meeting.layout, meeting.edges, meeting.sizes).points.get('trigger'), {x: 200, y: 40})
  const forked = jogging({x: 420, y: 200})
  forked.edges.push({id: 'u', from: 'trigger', to: 'b'})
  assert.deepEqual(straighten(forked.layout, forked.edges, forked.sizes).points.get('trigger'), {x: 300, y: 40})
})

test('changed jobs taken out of a block keep its reading order, across its lines', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f']
  const row = (id, status) => ({id, before: {id}, after: {id}, status})
  const rows = ids.map(id => row(id, ['c', 'd'].includes(id) ? 'modified' : 'unchanged'))
  // Three columns of two lines: c ends the first line and d starts the second, left of it.
  const points = new Map(ids.map((id, index) => [id, {x: 100 + (index % 3) * 100, y: index < 3 ? 100 : 200}]))
  const layout = {points, blocks: new Map([['block', {x: 200, y: 150, width: 300, height: 200, members: ids}]])}
  const sizes = new Map(ids.map(id => [id, {width: 80, height: 80}]))
  const ordered = changesFirst(layout, rows, sizes)
  const across = id => ordered.hints.get(id).x
  assert.ok(across('c') < across('d'), 'c reads before d')
  assert.ok(across('d') < across('a'), 'the changed jobs come first')
  assert.deepEqual(ordered.blocks.get('block'), ['a', 'b', 'e', 'f'])
})

test('the hints keep each layer on one centre line and the layers apart, whatever the jobs’ heights', () => {
  const ids = ['a', 'b', 'c', 'd']
  const rows = ids.map(id => ({id, before: {id}, after: {id}, status: id === 'b' ? 'modified' : 'unchanged'}))
  // Two jobs of different heights in a layer, and a layer one card below.
  const points = new Map([
    ['a', {x: 100, y: 140}],
    ['b', {x: 300, y: 100}],
    ['c', {x: 100, y: 300}],
    ['d', {x: 300, y: 300}],
  ])
  const sizes = new Map([
    ['a', {width: 80, height: 160}],
    ['b', {width: 80, height: 80}],
    ['c', {width: 80, height: 80}],
    ['d', {width: 80, height: 80}],
  ])
  const {hints} = changesFirst({points, blocks: new Map()}, rows, sizes)
  assert.equal(hints.get('a').y, hints.get('b').y)
  assert.ok(hints.get('b').x < hints.get('a').x, 'the changed job comes first')
  assert.equal(hints.get('c').y, hints.get('d').y)
  assert.ok(hints.get('c').y - hints.get('a').y > 100, 'the layers stay apart')
})

test('a matrix value that is an object reads as its keys and values, not JSON', () => {
  assert.equal(asText({os: 'ubuntu', otp: '27'}), 'os ubuntu · otp 27')
  assert.equal(asText({elixir: '1.17', pair: {otp: 27}}), 'elixir 1.17 · pair otp 27')
  assert.equal(asText('22'), '22')
  assert.equal(asText(22), '22')
})

test('a service reads as the image it runs, each port and each variable, so a new image is a change', () => {
  const service = (image, password) =>
    jobData({
      id: 'job:e2e',
      kind: 'job',
      label: 'e2e',
      data: {services: ['postgres'], serviceContainers: {postgres: {image, ports: ['5432:5432'], env: {POSTGRES_PASSWORD: password}}}},
    })
  const services = data =>
    data.services.flatMap(name => {
      const container = data.serviceContainers[name]
      return [`${name} ${container.image}`, ...container.ports, ...container.env.map(([key, value]) => `${key}=${value}`)]
    })
  assert.deepEqual(services(service('postgres:15', 'postgres')), ['postgres postgres:15', '5432:5432', 'POSTGRES_PASSWORD=postgres'])
  const card = changed =>
    renderToStaticMarkup(
      createElement(JobCard, {
        row: {id: 'job:e2e', before: changed.before, after: changed.after, status: 'modified'},
        frame: {props: {emphasis: () => 1, progress: 1}, side: 'diff', comparing: true, strength: () => 1},
      }),
    )
  const before = {
    id: 'job:e2e',
    kind: 'job',
    label: 'e2e',
    data: {services: ['postgres'], serviceContainers: {postgres: {image: 'postgres:14'}}},
  }
  const after = {
    id: 'job:e2e',
    kind: 'job',
    label: 'e2e',
    data: {services: ['postgres'], serviceContainers: {postgres: {image: 'postgres:15'}}},
  }
  const markup = card({before, after})
  assert.match(markup, /postgres:14/u)
  assert.match(markup, /postgres:15/u)
})
