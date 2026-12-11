import assert from 'node:assert/strict'
import {mkdtempSync, mkdirSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test} from 'node:test'
import {allChecks, checkTitles, ProbeUnanswered, runChecks, selectedChecks} from '../dist/src/index.js'
import {checkFailures, connectInspector, samples, scenarioKeys} from '../dist/playwright/index.js'
import {StageRecord, bounded} from '../dist/playwright/bounded.js'

const noop = () => undefined

test('scenario keys use the directory name for scenarios.json and the file name otherwise', () => {
  const root = mkdtempSync(join(tmpdir(), 'projections-testing-'))
  mkdirSync(join(root, 'graph'))
  const document = JSON.stringify({format: 'projections.scenarios', version: 0, scenarios: [{id: 'one'}, {id: 'two'}]})
  writeFileSync(join(root, 'graph', 'scenarios.json'), document)
  writeFileSync(join(root, 'edge-cases.scenarios.json'), document)
  assert.deepEqual(scenarioKeys(join(root, 'graph')), ['graph/one', 'graph/two'])
  assert.deepEqual(scenarioKeys(join(root, 'graph', 'scenarios.json')), ['graph/one', 'graph/two'])
  assert.deepEqual(scenarioKeys(join(root, 'edge-cases.scenarios.json')), ['edge-cases/one', 'edge-cases/two'])
})

test('connectInspector builds page URLs on the workbench origin', () => {
  const inspector = connectInspector('http://127.0.0.1:4400/?view=stage')
  assert.equal(inspector.page(), 'http://127.0.0.1:4400/')
  assert.equal(inspector.page({view: 'stage'}), 'http://127.0.0.1:4400/?view=stage')
  assert.equal(inspector.page({scenario: 'graph/one'}), 'http://127.0.0.1:4400/?scenario=graph%2Fone')
})

test('check failures are flattened with their titles; samples round trip', () => {
  assert.equal(allChecks.length, 54)
  const failures = checkFailures([
    {id: 'legend', title: checkTitles.legend, status: 'fail', details: ['two legends'], durationMs: 1},
    {id: 'selection', title: checkTitles.selection, status: 'pass', details: [], durationMs: 1},
    {id: 'step-holds', title: checkTitles['step-holds'], status: 'skip', details: ['no holds'], durationMs: 1},
  ])
  assert.deepEqual(failures, ['Legend drawn by the host: two legends'])
  assert.deepEqual(samples(2, {roundTrip: true}), [0, 0.5, 1, 0.5, 0])
})

/** A stage that records how it is driven, for a renderer declaring `modes`, drawing `drawn` entities in diff mode. */
function fakeDriver(
  modes,
  {
    clipped = [],
    drawn = [],
    capabilities = {},
    opening = () => ({viewport: {width: 1280, height: 650}, canvases: []}),
    overflow = () => ({scrollWidth: 300, clientWidth: 300, offenders: []}),
  } = {},
) {
  const loads = []
  let mode
  const sample = (id, paint) => ({key: id, id, box: [0, 0, 10, 10], opacity: 1, paint, text: id, parts: [], categories: {}})
  return {
    loads,
    driver: {
      async load(subject, options) {
        loads.push({subject, ...options})
        mode = options.comparisonMode
        return {
          status: 'ready',
          capabilities: {changeHighlighting: 'supported', ...(modes ? {comparisonModes: modes} : {}), ...capabilities},
          progress: 1,
          highlighting: 0,
          direction: 1,
          selection: null,
          selections: [],
          steps: [],
          controls: [],
          opened: [],
          errors: [],
          rejected: [],
        }
      },
      // Seeking keeps the loaded subject and mode.
      async seek(progress) {
        const {subject, ...options} = loads.at(-1)
        return this.load(subject, {...options, progress})
      },
      select: noop,
      hover: noop,
      state: () => ({selections: []}),
      async measure(call) {
        const unchanged = loads.at(-1).subject.comparison?.changes.length === 0
        if (call === 'samples') {
          return mode === 'diff' ? [sample('a', unchanged ? 'plain' : 'tinted'), sample('b', 'plain')] : [sample('b', 'plain')]
        }
        if (call === 'clipping') return clipped
        if (call === 'entities') return drawn
        if (call === 'overflow') return overflow(loads.at(-1))
        if (call === 'opening') return opening(loads.at(-1))
        return []
      },
      async compare() {
        return {protocolVersion: 0, changes: [], steps: []}
      },
      sleep: () => Promise.resolve(),
    },
  }
}
const extraction = ids => ({
  protocolVersion: 0,
  schema: 'graph/v0',
  entities: ids.map(id => ({id, kind: 'item', label: id})),
  relationships: [],
})
const subject = {
  mode: 'comparison',
  before: extraction(['b']),
  after: extraction(['a', 'b']),
  comparison: {
    protocolVersion: 0,
    changes: [{id: 'a', collection: 'entities', before: [], after: ['a'], status: 'added', correspondence: 'exact'}],
    steps: [{changes: ['a']}],
  },
}

test('checks share a presentation they only read, and load it again once one acts on it', async () => {
  const diffLoads = loads => loads.filter(load => load.comparisonMode === 'diff' && !load.width)
  const separately = []
  for (const id of ['diff-changes', 'diff-neutral', 'diff-clipping']) {
    const {driver} = fakeDriver(['diff'])
    separately.push(...(await runChecks(driver, subject, {checks: [id]})))
  }
  const shared = fakeDriver(['diff'])
  const together = await runChecks(shared.driver, subject, {checks: ['diff-changes', 'diff-neutral', 'diff-clipping']})
  const findings = results => results.map(({durationMs: _, ...result}) => result)
  assert.deepEqual(findings(together), findings(separately))
  // The comparison's diff and the unchanged diffs of each revision are loaded once by diff-changes; diff-neutral reads
  // its samples of two of them, and diff-clipping loads the comparison's diff again only to measure what isn't kept.
  assert.equal(diffLoads(shared.loads).length, 4)
  // A selection acts on the presentation: the next check that asks for it loads it anew.
  const acted = fakeDriver(['diff'], {drawn: ['a']})
  await runChecks(acted.driver, subject, {checks: ['affordances', 'identifiers']})
  assert.equal(diffLoads(acted.loads).length, 2)
})

test('a shared presentation is loaded before a check waits on it, and a reload that fails answers nothing', async () => {
  const events = []
  const logged = fakeDriver(['diff'])
  const {load, measure, sleep, state} = logged.driver
  Object.assign(logged.driver, {
    load: (loaded, options) => {
      events.push('load')
      return load(loaded, options)
    },
    measure: (call, args) => {
      events.push(call)
      return measure(call, args)
    },
    sleep: ms => {
      events.push('sleep')
      return sleep(ms)
    },
    state: () => {
      events.push('state')
      return state()
    },
  })
  await runChecks(logged.driver, subject, {checks: ['diff-clipping', 'legend']})
  // The legend check's load is answered from diff-clipping's, but its wait for the legend message follows a real load.
  assert.deepEqual(events.slice(-5), ['load', 'settle', 'sleep', 'legends', 'state'])
  // Once the comparison's diff fails to load again, a check that only samples it fails too, rather than being answered
  // from the load before.
  const failing = fakeDriver(['diff'])
  const real = failing.driver.load
  failing.driver.load = async (loaded, options) => {
    if (failing.loads.length >= 4) throw new Error('The renderer failed')
    return real(loaded, options)
  }
  const [changes, clipping, neutral] = await runChecks(failing.driver, subject, {checks: ['diff-changes', 'diff-clipping', 'diff-neutral']})
  assert.equal(changes.status, 'pass', changes.details.join('\n'))
  assert.equal(clipping.status, 'fail')
  assert.equal(neutral.status, 'fail')
})

test('stable-layout compares two diffs once each frame has the height its renderer asked for', async () => {
  // A new frame paints first at 320 px, then the host applies the renderer's 1217 px; a fitted drawing re-centres.
  let height = 1217
  let pending = 0
  const sample = () => ({
    key: 'a',
    id: 'a',
    box: [0, height === 320 ? 12 : 28.5, 10, 10],
    opacity: 1,
    paint: 'plain',
    text: 'a',
    parts: [],
    categories: {},
  })
  const driver = {
    async load(_subject, options) {
      // Only the first load starts a frame; the second reuses it at its height.
      height = options.highlighting === 1 ? 320 : 1217
      pending = options.highlighting === 1 ? 3 : 0
      return {
        status: 'ready',
        capabilities: {changeHighlighting: 'supported', comparisonModes: ['diff']},
        progress: 1,
        highlighting: 0,
        direction: 1,
        selection: null,
        selections: [],
        steps: [],
        controls: [],
        opened: [],
        errors: [],
        rejected: [],
      }
    },
    seek: () => Promise.resolve(),
    select: noop,
    hover: noop,
    state: () => ({selections: [], height: 1217}),
    async measure(call) {
      if (call === 'settle' && pending && !--pending) height = 1217
      if (call === 'samples') return [sample()]
      if (call === 'opening') return {viewport: {width: 1280, height}, canvases: []}
      return []
    },
    async compare() {
      return {protocolVersion: 0, changes: [], steps: []}
    },
    sleep: () => Promise.resolve(),
  }
  const [result] = await runChecks(driver, subject, {checks: ['stable-layout']})
  assert.equal(result.status, 'pass', result.details.join('\n'))
})

test('stable-layout passes a diff that highlighting scrolls to its change, and fails one that status moves', async () => {
  // A tall diff whose change is far below the fold: with highlighting, its scroll container shows the change, so every
  // item's box is 3639 px higher, at the same place in what scrolls.
  const check = async (moved, anchored = false) => {
    const {driver, loads} = fakeDriver(['diff'])
    const measure = driver.measure
    driver.measure = async call => {
      if (call !== 'samples') return measure(call)
      const on = loads.at(-1).highlighting === 1
      return ['service', 'rpc'].map((id, index) => ({
        key: id,
        id,
        box: [25, (on && !anchored ? -3615.5 : 23.5) + index * 40 + (on && moved && !anchored ? 4 : 0), 185.5, 15],
        placed: [25, 23.5 + index * 40 + (on && moved ? 4 : 0)],
        opacity: 1,
        paint: 'plain',
        text: id,
        parts: [],
        categories: {},
      }))
    }
    const [result] = await runChecks(driver, subject, {checks: ['stable-layout']})
    return result
  }
  const scrolled = await check(false)
  assert.equal(scrolled.status, 'pass', scrolled.details.join('\n'))
  const moved = await check(true)
  assert.equal(moved.status, 'fail')
  assert.match(
    moved.details[0],
    /"service" is at \[25, 23.5, 185.5, 15\] in what scrolls around it without highlighting but \[25, 27.5, 185.5, 15\] with it/u,
  )
  // A shift that a scroll hides (scroll anchoring keeps the moved item where it was in the viewport) still fails.
  const anchored = await check(true, true)
  assert.equal(anchored.status, 'fail')
})

test('a card that presents a changed item in data-entity-aliases draws its change, and may show it', async () => {
  // A package folded into the card of the package that brought it: no element of its own. Only the comparison's card
  // presents it; an unchanged comparison draws the same card plain and presenting nothing.
  const card = (paint, aliases) => ({
    key: 'b',
    id: 'b',
    box: [0, 0, 10, 10],
    opacity: 1,
    paint,
    text: 'b',
    parts: [],
    categories: {},
    aliases,
  })
  const check = async (id, aliases, marked = true) => {
    const {driver, loads} = fakeDriver(['diff'])
    driver.measure = async call => {
      if (call !== 'samples') return []
      const unchanged = loads.at(-1).subject.comparison?.changes.length === 0
      return [unchanged ? card('plain', []) : card(marked ? 'tinted' : 'plain', aliases)]
    }
    const [result] = await runChecks(driver, subject, {checks: [id]})
    return result
  }
  assert.equal((await check('diff-changes', ['a'])).status, 'pass')
  const missing = await check('diff-changes', [])
  assert.equal(missing.status, 'fail')
  assert.match(missing.details[0], /presents it in data-entity-aliases/u)
  // Presented, but drawn as an unchanged comparison draws the same card: nothing marks the change.
  const unmarked = await check('diff-changes', ['a'], false)
  assert.equal(unmarked.status, 'fail')
  assert.match(unmarked.details[0], /drawn exactly as an unchanged comparison draws it/u)
  // The card's emphasis is the change's, not an unchanged item's.
  assert.notEqual((await check('diff-neutral', ['a'])).status, 'fail')
  assert.equal((await check('diff-neutral', [])).status, 'fail')
  // After the step that changes it, highlighting may tint the card that presents it.
  const highlighted = async aliases => {
    const {driver, loads} = fakeDriver(['animated'])
    const load = driver.load.bind(driver)
    driver.load = async (loaded, options) => ({...(await load(loaded, options)), steps: [0, 0.5, 1]})
    driver.seek = async (progress, options = {}) => {
      const {subject: loaded, ...rest} = loads.at(-1)
      return driver.load(loaded, {...rest, ...options, progress})
    }
    driver.measure = async call => (call === 'samples' ? [card(loads.at(-1).highlighting === 1 ? 'tinted' : 'plain', aliases)] : [])
    const [result] = await runChecks(driver, subject, {checks: ['highlight-scope']})
    return result
  }
  assert.equal((await highlighted(['a'])).status, 'pass')
  assert.equal((await highlighted([])).status, 'fail')
})

test('quiet-endpoints reads status from status parts, not from an item’s own name', async () => {
  const route = 'endpoint:POST /Library/Movies/Added'
  const named = {
    mode: 'comparison',
    before: {...extraction([]), entities: [{id: route, kind: 'endpoint', label: 'POST /Library/Movies/Added'}]},
    after: {
      ...extraction([]),
      entities: [
        {id: route, kind: 'endpoint', label: 'POST /Library/Movies/Added'},
        {id: 'member:ChangeKind.Removed', kind: 'member', label: 'Removed'},
        {id: 'job:nightly', kind: 'job', label: 'nightly', data: {steps: [{run: {when: {on: {kind: {name: 'Modified'}}}}}]}},
      ],
    },
    comparison: {
      protocolVersion: 0,
      changes: [
        {id: 'member:ChangeKind.Removed', collection: 'entities', before: [], after: ['member:ChangeKind.Removed'], status: 'added'},
      ],
      steps: [{changes: ['member:ChangeKind.Removed']}],
    },
  }
  const run = async drawn => {
    // Endpoints are an animated transition's: a held pane is a static comparison, which quiet-endpoints skips.
    const driver = fakeDriver(['animated']).driver
    driver.measure = async call =>
      call === 'samples'
        ? drawn.map(sample => ({box: [0, 0, 10, 10], opacity: 1, paint: 'plain', parts: [], categories: {}, ...sample}))
        : []
    return (await runChecks(driver, named, {checks: ['quiet-endpoints']}))[0]
  }
  // Labels that hold status words are names, at both endpoints.
  const names = await run([
    {key: route, id: route, text: 'POST /Library/Movies/Added', status: []},
    {key: 'member:ChangeKind.Removed', id: 'member:ChangeKind.Removed', text: 'Removed', status: []},
    // However deep its data holds the word.
    {key: 'job:nightly', id: 'job:nightly', text: 'nightly Modified', status: []},
  ])
  assert.equal(names.status, 'pass', names.details.join('\n'))
  // A status badge fails, even beside a name holding the same word.
  const badged = await run([{key: route, id: route, text: 'POST /Library/Movies/Added Added', status: ['Added']}])
  assert.equal(badged.status, 'fail')
  assert.match(
    badged.details[0],
    /At Before \(progress 0\), "endpoint:POST \/Library\/Movies\/Added" shows "Added"; endpoints carry no status\./u,
  )
  // Status text the item's name doesn't hold still fails, marked or not.
  const loose = await run([{key: 'member:ChangeKind.Removed', id: 'member:ChangeKind.Removed', text: 'Removed Added', status: []}])
  assert.equal(loose.status, 'fail')
  assert.match(loose.details[0], /shows "Added"/u)
})

test('quiet-endpoints reads a status word in the name of what an item relates as a name', async () => {
  const job = 'job:send.recipient.removed.email'
  const link = `enqueues:admin->${job}`
  const jobs = {
    ...extraction([]),
    entities: [
      {id: 'enqueuer:admin', kind: 'enqueuer', label: 'admin'},
      {id: job, kind: 'job', label: 'Send Recipient Removed Email'},
    ],
    relationships: [{id: link, kind: 'enqueues', from: 'enqueuer:admin', to: job, data: {}}],
  }
  const related = {
    mode: 'comparison',
    before: jobs,
    after: jobs,
    comparison: {protocolVersion: 0, changes: [], steps: []},
  }
  const run = async drawn => {
    const driver = fakeDriver(['animated']).driver
    driver.measure = async call =>
      call === 'samples'
        ? drawn.map(sample => ({box: [0, 0, 10, 10], opacity: 1, paint: 'plain', parts: [], categories: {}, status: [], ...sample}))
        : []
    return (await runChecks(driver, related, {checks: ['quiet-endpoints']}))[0]
  }
  // A relationship row drawn with its target's name, and the enqueuer's card holding that row.
  const named = await run([
    {key: link, id: link, text: 'enqueues Send Recipient Removed Email'},
    {key: 'enqueuer:admin', id: 'enqueuer:admin', text: 'admin enqueues Send Recipient Removed Email', parts: [link]},
  ])
  assert.equal(named.status, 'pass', named.details.join('\n'))
  // A status word no name it draws holds still fails.
  const loose = await run([{key: link, id: link, text: 'enqueues Send Recipient Removed Email Added'}])
  assert.equal(loose.status, 'fail')
  assert.match(loose.details[0], /shows "Added"/u)
})

test('touching fails a boxed value against its card’s frame, as well as against another box', async () => {
  const unit = (edges, touching = []) => ({unit: 'li.card', text: 20, boxes: 1, examples: [], touching, edges, mixed: []})
  const run = async units => {
    const {driver} = fakeDriver(['diff'])
    const {measure} = driver
    driver.measure = async call => (call === 'craft' ? {units, tables: [], bands: []} : measure(call))
    return (await runChecks(driver, subject, {checks: ['touching']}))[0]
  }
  assert.equal((await run([unit([])])).status, 'pass')
  const flush = await run([unit([{box: 'span.pk-chip', side: 'left', gap: 0}])])
  assert.equal(flush.status, 'fail')
  assert.match(flush.details[0], /^In the diff, span\.pk-chip in li\.card is 0px from its left edge: inset boxed values inside a card/u)
})

test('checks run per declared comparison mode', async () => {
  const status = results => Object.fromEntries(results.map(result => [result.id, result.status]))
  const diffOnly = fakeDriver(['diff'])
  const only = await runChecks(diffOnly.driver, subject, {
    checks: ['neutral-endpoints', 'step-holds', 'highlight-scope', 'diff-changes', 'diff-neutral', 'diff-clipping', 'legend'],
  })
  assert.deepEqual(status(only), {
    'neutral-endpoints': 'skip',
    'step-holds': 'skip',
    'highlight-scope': 'skip',
    'diff-changes': 'pass',
    'diff-neutral': 'pass',
    'diff-clipping': 'pass',
    legend: 'pass',
  })
  // The default mode (side by side when supported, else the first in canonical order) presents the other checks.
  assert.equal(diffOnly.loads.at(-1).comparisonMode, 'diff')

  const defaults = fakeDriver(undefined)
  const all = status(await runChecks(defaults.driver, subject, {checks: ['diff-changes', 'diff-clipping', 'legend']}))
  assert.deepEqual(all, {'diff-changes': 'skip', 'diff-clipping': 'skip', legend: 'pass'})
  assert.equal(defaults.loads.at(-1).comparisonMode, undefined)

  const clipped = await runChecks(
    fakeDriver(['diff', 'side-by-side'], {clipped: ['div.row shows 10×0px of its 10×20px content']}).driver,
    subject,
    {checks: ['diff-clipping']},
  )
  assert.equal(clipped[0].status, 'fail')
  assert.match(clipped[0].details[0], /10×0px/u)
})

test('a zoomable renderer opens fitted in a fixed frame, or at the 8 px text floor on its start; its smallest text is reported', async () => {
  const canvas = (load, overrides = {}) => ({
    element: 'div.graph-scroll',
    zoom: 1,
    entities: 3,
    area: [0, 0, load.width ?? 1280, load.height],
    content: [16, 16, 300, 200],
    outside: [],
    start: {element: 'g.graph-node[data-entity-id="a"]', corner: [16, 16], inView: 'top-left'},
    cut: [],
    changes: {count: 0, inView: 0, whole: 0},
    scrolls: false,
    smallestText: load.width ? 4.2 : 9.8,
    ...overrides,
  })
  const run = async (modes, opening) => {
    const fake = fakeDriver(modes, {
      opening: load => ({viewport: {width: load.width ?? 1280, height: load.height}, canvases: opening(load)}),
    })
    const [result] = await runChecks(fake.driver, subject, {checks: ['opens-fitted']})
    return {result, loads: fake.loads.slice(1)}
  }
  // Document-style renderers have no zoomable canvas.
  assert.equal((await run(['diff'], () => [])).result.status, 'skip')
  // Fitted everywhere: passes, and says how small the text is.
  const fitted = await run(['diff', 'side-by-side', 'animated'], load => [canvas(load)])
  assert.equal(fitted.result.status, 'pass')
  assert.ok(
    fitted.result.details.some(detail =>
      /full width \(1280×650\), the diff: fitted, 3 entities in view, smallest text 9\.8px/u.test(detail),
    ),
    fitted.result.details.join('\n'),
  )
  assert.ok(fitted.result.details.some(detail => /390px \(390×700\), side by side at After \(progress 1\): fitted.*4\.2px/u.test(detail)))
  // Each presentation in a frame of fixed size: the diff, then the first progress mode, at full and phone width.
  assert.deepEqual(
    fitted.loads.map(load => [load.comparisonMode, load.width, load.height]),
    [
      ['diff', undefined, 650],
      ['side-by-side', undefined, 650],
      ['side-by-side', undefined, 650],
      ['diff', 390, 700],
      ['side-by-side', 390, 700],
      ['side-by-side', 390, 700],
    ],
  )
  // At the floor: zoomed until the smallest text is 8 px, its start in view, the rest scrolled to. Passes and says so.
  const outside = ['g.graph-node[data-entity-id="c"] at [1400, 10, 1520, 90]']
  const floored = await run(['diff'], load => [canvas(load, {zoom: 2, scrolls: true, smallestText: 8, outside})])
  assert.equal(floored.result.status, 'pass', floored.result.details.join('\n'))
  assert.ok(
    floored.result.details.some(detail => /at the 8px floor \(zoom 2, fitted text would be 4px\), opens on its top-left/u.test(detail)),
  )
  // Opened zoomed further than the floor (the former 11 px floor), below it, where the fit was readable, or away
  // from its start: fails, naming the fix.
  const zoomed = await run(['diff'], load => [canvas(load, {zoom: 1.4, scrolls: true, smallestText: 11})])
  assert.equal(zoomed.result.status, 'fail')
  assert.match(zoomed.result.details[0], /opens zoomed \(1\.4\) further than the 8px floor \(smallest text 11px\)/u)
  const small = await run(['diff'], load => [canvas(load, {zoom: 1.4, scrolls: true, smallestText: 7, outside})])
  assert.match(small.result.details[0], /with smallest text 7px, below the 8px floor, and not everything fits/u)
  const readable = await run(['diff'], load => [canvas(load, {zoom: 1.2, scrolls: true, smallestText: 10})])
  assert.match(readable.result.details[0], /although fitted its smallest text would be 8\.33px, at least the 8px floor; open fitted/u)
  const away = await run(['diff'], load => [
    canvas(load, {zoom: 2, scrolls: true, smallestText: 8, outside, start: {element: 'g.graph-node', corner: [-200, 300], inView: false}}),
  ])
  assert.match(
    away.result.details[0],
    /opens at the 8px floor scrolled away from the start of its content: g\.graph-node at \[-200, 300\]/u,
  )
  // Its top row's middle in view, but a card cut off at the left edge (a row too wide to centre): fails.
  const leftCut = await run(['diff'], load => [
    canvas(load, {
      zoom: 2,
      scrolls: true,
      smallestText: 8,
      outside,
      start: {element: 'g.graph-node', corner: [-40, 16], inView: 'top-centre'},
      cut: ['g.graph-node[data-entity-id="vscode"] at [-40, 16, 120, 96]'],
    }),
  ])
  assert.equal(leftCut.result.status, 'fail')
  assert.match(
    leftCut.result.details[0],
    /with an entity cut off at the left or top edge of the visible canvas \[0, 0, 1280, 650\], for example g\.graph-node\[data-entity-id="vscode"\]/u,
  )
  // A diff that doesn't fit may open on its changes instead of its start: zoomed past the floor only to fit them all.
  const start = {element: 'g.graph-node', corner: [-200, 300], inView: false}
  const changes = (count, inView, whole, smallestText) =>
    run(['diff'], load => [canvas(load, {zoom: 2, scrolls: true, smallestText, outside, start, changes: {count, inView, whole}})])
  const onChanges = await changes(3, 3, 3, 9.6)
  assert.equal(onChanges.result.status, 'pass', onChanges.result.details.join('\n'))
  assert.ok(onChanges.result.details.some(detail => /on its changes \(zoom 2\), 3 of 3 wholly in view/u.test(detail)))
  assert.equal((await changes(3, 1, 1, 8)).result.status, 'pass')
  assert.match((await changes(3, 1, 1, 12)).result.details[0], /further than the 8px floor \(smallest text 12px\) with 2 of its 3 changes/u)
  assert.match((await changes(3, 0, 0, 8)).result.details[0], /with none of its 3 changes in view/u)
  // Below the floor but fitted, everything in view: passes (the phone frame above, at 4.2 px).
  const cut = await run(['diff'], load =>
    load.width ? [canvas(load, {outside: ['g.graph-node[data-entity-id="a"] at [400, 10, 520, 90]']})] : [canvas(load)],
  )
  assert.equal(cut.result.status, 'fail')
  assert.deepEqual(cut.result.details.length, 1)
  assert.match(
    cut.result.details[0],
    /^At 390px \(390×700\), the diff, 1 of 3 entities are outside the visible canvas \[0, 0, 390, 700\], for example g\.graph-node/u,
  )
})

test('the relationships check expects a drawn relationship between drawn entities, unless the renderer opts out', async () => {
  const linked = {
    mode: 'extraction',
    extraction: {...extraction(['a', 'b', 'c']), relationships: [{id: 'calls:a->b', kind: 'calls', from: 'a', to: 'b'}]},
  }
  const run = async options => (await runChecks(fakeDriver(undefined, options).driver, linked, {checks: ['relationships']}))[0]
  const missing = await run({drawn: ['a', 'b', 'c']})
  assert.equal(missing.status, 'fail')
  assert.match(missing.details[0], /calls:a->b/u)
  assert.match(missing.details[0], /drawsRelationships: false/u)
  assert.equal((await run({drawn: ['a', 'b', 'c', 'calls:a->b']})).status, 'pass')
  // Nothing to expect when an endpoint isn't drawn, or when the renderer declares it draws none.
  assert.equal((await run({drawn: ['a', 'c']})).status, 'skip')
  assert.equal((await run({drawn: ['a', 'b'], capabilities: {drawsRelationships: false}})).status, 'skip')
})

test('the relationships check expects only the relationships the presentation draws', async () => {
  const linked = {
    mode: 'extraction',
    extraction: {
      ...extraction(['a', 'b', 'c']),
      relationships: [
        {id: 'bundles:a->b', kind: 'bundles', from: 'a', to: 'b'},
        {id: 'depends-on:a->c', kind: 'depends-on', from: 'a', to: 'c'},
      ],
    },
  }
  const run = async (drawn, rendererOptions) =>
    (await runChecks(fakeDriver(undefined, {drawn}).driver, linked, {checks: ['relationships'], rendererOptions}))[0]
  // Drawing only depends-on, the renderer passes without the bundles relationship it was asked not to draw.
  assert.equal((await run(['a', 'b', 'c', 'depends-on:a->c'], {relationships: 'depends-on'})).status, 'pass')
  // A kind it draws between drawn entities must still be marked.
  const missing = await run(['a', 'b', 'c', 'bundles:a->b'], {relationships: 'depends-on'})
  assert.equal(missing.status, 'fail')
  assert.match(missing.details[0], /depends-on:a->c/u)
  // No relationship of that kind between drawn entities: nothing to expect.
  assert.equal((await run(['a', 'b'], {relationships: 'depends-on'})).status, 'skip')
  // `all`, or no option, expects every kind; relationships turned off expect none.
  assert.equal((await run(['a', 'b', 'c'], {relationships: 'all'})).status, 'fail')
  assert.equal((await run(['a', 'b', 'c'], {showRelationships: false})).status, 'skip')
})

/** A stage whose renderer document measures as `elements(colorMode)`, with a small theme. */
function styledDriver(elements, exemptions = []) {
  let colorMode = 'light'
  const tokens = mode => ({
    colors:
      mode === 'light'
        ? {'color-fg': '#111111', 'color-bg': '#ffffff', 'color-added': '#00aa00'}
        : {'color-fg': '#eeeeee', 'color-bg': '#000000', 'color-added': '#33ff33'},
    fontSizes: [12, 13, 14],
    fontFamilies: ['sans'],
    fontWeights: [400, 600],
    spaces: [4, 8],
    radii: [6],
    borderWidths: [1, 2],
  })
  return {
    async load(_subject, options) {
      colorMode = options.colorMode ?? 'light'
      return {status: 'ready', capabilities: {changeHighlighting: 'supported', comparisonModes: ['diff']}}
    },
    async measure(call) {
      if (call === 'styles') return {tokens: tokens(colorMode), elements: elements(colorMode), exemptions}
      return undefined
    },
    sleep: () => Promise.resolve(),
  }
}
const element = (index, properties) => ({
  element: `span.part${index}`,
  index,
  colors: {},
  spacing: {},
  radii: {},
  borders: {},
  category: false,
  ...properties,
})

test('the styling checks hold colors, type and spacing to the theme, in both color modes', async () => {
  const pair = (light, dark) => mode => (mode === 'light' ? light : dark)
  const colors = [
    // The token, the token faded, and one mix of two tokens in the same proportion in both modes.
    pair('#111111', '#eeeeee'),
    pair('rgba(0, 170, 0, 0.50)', 'rgba(51, 255, 51, 0.50)'),
    pair('#888888', '#777777'),
    // A literal; and a gray that is a mix in light mode but not in dark.
    pair('#3366cc', '#3366cc'),
    pair('#888888', '#888888'),
  ]
  const driver = styledDriver(mode => [
    ...colors.map((color, index) =>
      element(index, {colors: {color: color(mode)}, font: {size: 14, family: 'sans', weight: 400, text: 'ok'}}),
    ),
    // Categorical parts follow the palette, not the theme.
    element(10, {colors: {'background-color': '#123456'}, category: true}),
    element(11, {font: {size: 10, family: 'sans', weight: 400, text: 'tiny'}}),
    element(12, {font: {size: 15, family: 'serif', weight: 500, text: 'odd'}}),
    element(13, {font: {size: 11, family: 'sans', weight: 600, text: 'floor'}}),
    element(14, {
      spacing: {'padding-top': 5, 'padding-bottom': 5, 'margin-left': -8, 'padding-left': 1},
      radii: {'top-left': 5, 'top-right': 3, 'bottom-left': 'pill'},
      borders: {top: 1, left: 3},
    }),
  ])
  const results = await runChecks(driver, subject, {checks: ['palette', 'type-scale', 'spacing']})
  const by = Object.fromEntries(results.map(result => [result.id, result]))
  assert.deepEqual(
    results.map(result => result.status),
    ['fail', 'fail', 'fail'],
  )
  const palette = by.palette.details.join('\n')
  assert.match(palette, /span\.part3 color is #3366cc in light, #3366cc in dark, not a theme color/u)
  assert.match(palette, /span\.part4 color is #888888 in light, #888888 in dark/u)
  assert.doesNotMatch(palette, /part[0-2]\b|part10/u)
  // Measured in diff mode at full and phone width, each in light and dark: reported once per element and value.
  assert.equal(by.palette.details.filter(line => line.includes('part3')).length, 1)
  const type = by['type-scale'].details.join('\n')
  assert.match(type, /span\.part11 \("tiny"\) is 10px, below the 11px floor/u)
  assert.match(type, /span\.part12 \("odd"\) is 15px, not on the type scale \(11, 12, 13, 14 px\)/u)
  assert.match(type, /span\.part12 \("odd"\) is set in serif/u)
  assert.match(type, /span\.part12 \("odd"\) has font-weight 500/u)
  assert.doesNotMatch(type, /part13|part[0-4] /u)
  const spacing = by.spacing.details.join('\n')
  assert.match(spacing, /span\.part14 padding-top, padding-bottom are 5px, off the space scale \(0, 1, 2, 4, 8 px\)/u)
  assert.match(spacing, /span\.part14 border-top-right-radius is 3px, not a radius token/u)
  assert.match(spacing, /span\.part14 border-left-width is 3px, not a border-width token/u)
  assert.doesNotMatch(spacing, /margin-left|padding-left|top-left|bottom-left|border-top-width/u)
})

test('stage-surface passes a field on the stage or transparent and names whatever paints a lighter page', async () => {
  const stage = {light: '#efeee9', dark: '#0b0b0d'}
  const fieldDriver = paint => {
    let colorMode = 'light'
    return {
      async load(_subject, options) {
        colorMode = options.colorMode ?? 'light'
        return {status: 'ready', capabilities: {changeHighlighting: 'supported', comparisonModes: ['diff']}}
      },
      async measure(call) {
        if (call !== 'stageSurface') return undefined
        const surface = ['top left', 'top right', 'left side', 'right side'].map(where => ({where, at: '2, 2', ...paint(where, colorMode)}))
        return {stage: stage[colorMode], samples: surface}
      },
      sleep: () => Promise.resolve(),
    }
  }
  const onStage = fieldDriver((where, mode) =>
    where === 'top right' ? {color: 'transparent', element: 'nothing (the host frame)'} : {color: stage[mode], element: 'div.view'},
  )
  const [passing] = await runChecks(onStage, subject, {checks: ['stage-surface']})
  assert.equal(passing.status, 'pass')
  const onPage = fieldDriver((where, mode) =>
    where === 'left side'
      ? {color: mode === 'light' ? '#fbfaf8' : '#101012', element: 'div.fp-stage'}
      : {color: stage[mode], element: 'div.view'},
  )
  const [failing] = await runChecks(onPage, subject, {checks: ['stage-surface']})
  assert.equal(failing.status, 'fail')
  assert.equal(failing.details.length, 2)
  assert.match(
    failing.details[0],
    /In diff mode \(light\), the field at its left side \(2, 2\) is #fbfaf8, painted by div\.fp-stage, not the stage \(#efeee9\)/u,
  )
  assert.match(failing.details[1], /In diff mode \(dark\), .* is #101012/u)
})

test('stage-insets passes equal insets, names uneven ones and skips fitted drawings and stages without cards', async () => {
  const insetDriver = measured => ({
    load: async () => ({status: 'ready', capabilities: {changeHighlighting: 'supported', comparisonModes: ['diff']}}),
    measure: async (call, _args) => (call === 'stageInsets' ? measured : undefined),
    sleep: () => Promise.resolve(),
  })
  const even = {cards: 1, first: 'div.panel', insets: {top: 12, right: 12, bottom: 12.4, left: 12}}
  const [passing] = await runChecks(insetDriver(even), subject, {checks: ['stage-insets']})
  assert.equal(passing.status, 'pass')
  const uneven = {cards: 2, first: 'section.group', insets: {top: 8, right: 12, bottom: 60, left: 12}}
  const [failing] = await runChecks(insetDriver(uneven), subject, {checks: ['stage-insets']})
  assert.equal(failing.status, 'fail')
  assert.equal(failing.details.length, 2)
  assert.match(
    failing.details[0],
    /^At full width, the cards on the stage \(section\.group and 1 more\) are 8px from the frame's top, 12px from its right, 60px from the content's end and 12px from its left/u,
  )
  assert.match(failing.details[1], /^At 390px/u)
  const [fitted] = await runChecks(insetDriver({cards: 0, fitted: 'div.canvas'}), subject, {checks: ['stage-insets']})
  assert.equal(fitted.status, 'skip')
  assert.match(fitted.details[0], /centres a fitted drawing \(div\.canvas\)/u)
  const overlaid = {cards: 1, first: 'div.panel', overlaid: 30, insets: {top: 30, right: 8, bottom: 8, left: 8}}
  const [clear] = await runChecks(insetDriver(overlaid), subject, {checks: ['stage-insets']})
  assert.equal(clear.status, 'pass')
  const under = {...overlaid, insets: {top: 8, right: 8, bottom: 8, left: 8}}
  const [covered] = await runChecks(insetDriver(under), subject, {checks: ['stage-insets']})
  assert.equal(covered.status, 'fail')
  assert.match(covered.details[0], /the host overlays the top 30px: stage-inset-top/u)
  const [bare] = await runChecks(insetDriver({cards: 0}), subject, {checks: ['stage-insets']})
  assert.equal(bare.status, 'skip')
})

test('an exempted subtree passes the styling checks and is listed with its reason', async () => {
  const driver = styledDriver(
    mode => [element(0, {colors: {color: mode === 'light' ? '#111111' : '#eeeeee'}})],
    ['div.heatmap: values are colored by magnitude'],
  )
  const [result] = await runChecks(driver, {mode: 'extraction', extraction: extraction(['a'])}, {checks: ['palette']})
  assert.equal(result.status, 'pass')
  assert.deepEqual(result.details, ['Exempt (data-projections-off-system): div.heatmap: values are colored by magnitude'])
})

test('a summary the renderer sends must count what the documents have, per kind', async () => {
  const run = async summary => {
    const {driver} = fakeDriver(undefined)
    driver.state = () => ({selections: [], ...(summary ? {summary} : {})})
    const [result] = await runChecks(driver, subject, {checks: ['summary']})
    return result
  }
  const noun = {singular: 'item', plural: 'items'}
  assert.equal((await run(undefined)).status, 'skip')
  assert.equal((await run([{collection: 'entities', kind: 'item', noun, count: 2, added: 1}])).status, 'pass')
  const wrong = await run([
    {kind: 'item', noun, count: 3},
    {kind: 'ghost', noun: {singular: 'ghost', plural: 'ghosts'}, count: 1},
  ])
  assert.equal(wrong.status, 'fail')
  assert.match(wrong.details.join('\n'), /a total of 3 for "items" \(kind item\); the documents have 2/u)
  assert.match(wrong.details.join('\n'), /reports 0 added for "items" \(kind item\); the documents have 1/u)
  assert.match(wrong.details.join('\n'), /counts "ghosts" \(kind ghost\), which neither document has/u)
  const fact = {type: 'fact', id: 'new', noun: {singular: 'new item', plural: 'new items'}, count: 1}
  assert.equal(
    (
      await run([
        {...fact, ids: ['a']},
        {...fact, id: 'loose', count: 9},
      ])
    ).status,
    'pass',
  )
  const ghost = await run([{...fact, ids: ['a', 'ghost']}])
  assert.equal(ghost.status, 'fail')
  assert.match(ghost.details.join('\n'), /fact "new" names 1 item neither document has: ghost/u)
  // A fact's changes are part of what it counts.
  assert.equal((await run([{...fact, id: 'measure', count: 10, added: 4, removed: 6}])).status, 'pass')
  const over = await run([{...fact, count: 1, added: 2}])
  assert.equal(over.status, 'fail')
  assert.match(over.details.join('\n'), /fact "new" reports 2 added of a count of 1; what was added is part of the count/u)
})

test("one extraction's facts have no changes, and the summary is the same at every progress", async () => {
  const noun = {singular: 'rule', plural: 'rules'}
  const {driver} = fakeDriver(undefined)
  driver.state = () => ({selections: [], summary: [{type: 'fact', id: 'rules', noun, count: 1, added: 1}]})
  const [single] = await runChecks(driver, {mode: 'extraction', extraction: extraction(['a'])}, {checks: ['summary']})
  assert.equal(single.status, 'fail')
  assert.match(single.details.join('\n'), /fact "rules" reports added counts for one extraction, which has no changes/u)
  // A summary that follows the progress fails: the bar describes the whole comparison.
  const scrubbed = fakeDriver(undefined)
  let progress = 0
  const {seek} = scrubbed.driver
  scrubbed.driver.seek = async function (next) {
    progress = next
    return seek.call(this, next)
  }
  scrubbed.driver.state = () => ({selections: [], summary: [{type: 'fact', id: 'rules', noun, count: progress < 1 ? 0 : 1}]})
  const [moving] = await runChecks(scrubbed.driver, subject, {checks: ['summary']})
  assert.equal(moving.status, 'fail')
  assert.match(moving.details.join('\n'), /The summary changes while scrubbing/u)
})

test('frame-edges fails a rounded corner whose fill is painted over its edge, in either color mode, once', async () => {
  const frameDriver = covered => ({
    async load() {
      return {status: 'ready', steps: [], capabilities: {changeHighlighting: 'supported', comparisonModes: ['diff']}}
    },
    async measure(call) {
      return call === 'frames' ? covered : undefined
    },
    sleep: () => Promise.resolve(),
  })
  const [passing] = await runChecks(frameDriver([]), subject, {checks: ['frame-edges']})
  assert.equal(passing.status, 'pass', passing.details.join('\n'))
  const [failing] = await runChecks(frameDriver([{element: 'div.stage', fill: 'p.note'}]), subject, {checks: ['frame-edges']})
  assert.equal(failing.status, 'fail')
  // The same finding in light and dark is one line.
  assert.deepEqual(failing.details, [
    "p.note fills a rounded corner of div.stage over its edge: draw the edge over it (the kit's `pk-frame`) (2 like it)",
  ])
  const [claimed] = await runChecks(frameDriver([{element: 'section.pk-group', rule: '.card::after { content }'}]), subject, {
    checks: ['frame-edges'],
  })
  assert.deepEqual(claimed.details, [
    '`.card::after { content }` draws in the `::after` of section.pk-group, a kit frame, which is its edge: draw it in an element of its own (2 like it)',
  ])
})

test('region-insets fails text of several lines against a change region, once per region kind and side', async () => {
  const insetDriver = flush => ({
    async load() {
      return {status: 'ready', steps: [], capabilities: {changeHighlighting: 'supported', comparisonModes: ['diff']}}
    },
    async measure(call) {
      return call === 'insets' ? flush : undefined
    },
    sleep: () => Promise.resolve(),
  })
  const [passing] = await runChecks(insetDriver([]), subject, {checks: ['region-insets']})
  assert.equal(passing.status, 'pass', passing.details.join('\n'))
  const [failing] = await runChecks(
    insetDriver([
      {element: 'li.pk-relationship.pk-region[data-entity-id="a"]', side: 'left', gap: 3},
      {element: 'li.pk-relationship.pk-region[data-entity-id="b"]', side: 'left', gap: 3},
    ]),
    subject,
    {checks: ['region-insets']},
  )
  assert.equal(failing.status, 'fail')
  // Two regions alike, at full and phone width, are one line.
  assert.deepEqual(failing.details, [
    'In the diff, li.pk-relationship.pk-region[data-entity-id="a"]\'s lines of text are drawn 3px from its left edge: pad a region that holds several lines (the kit\'s `RelationshipItem` does) (4 like it)',
  ])
})

test('label-centring fails a label off its centre, once per kind, saying which way', async () => {
  const labelDriver = labels => ({
    async load() {
      return {status: 'ready', steps: [], capabilities: {changeHighlighting: 'supported', comparisonModes: ['diff']}}
    },
    async measure(call) {
      return call === 'labels' ? labels : undefined
    },
    sleep: () => Promise.resolve(),
  })
  const [passing] = await runChecks(labelDriver([]), subject, {checks: ['label-centring']})
  assert.equal(passing.status, 'pass', passing.details.join('\n'))
  const [failing] = await runChecks(
    labelDriver([
      {element: 'span.chip[data-entity-id="a"]', above: 4, below: 5},
      {element: 'span.chip[data-entity-id="b"]', above: 4.2, below: 5.1},
    ]),
    subject,
    {checks: ['label-centring']},
  )
  assert.equal(failing.status, 'fail')
  assert.deepEqual(failing.details, [
    'span.chip[data-entity-id="a"] sets its text 0.5px high of its centre (4px above the capitals, 5px below the baseline): put the text in the kit\'s `pk-label` (2 like it)',
  ])
  // Text in a `pk-label` already: the hint says what else sets it off.
  const [trimmed] = await runChecks(labelDriver([{element: 'li.row[data-entity-id="c"]', above: 6, below: 5, trimmed: true}]), subject, {
    checks: ['label-centring'],
  })
  assert.match(
    trimmed.details[0],
    /low of its centre .*: its text is in a \x60pk-label\x60 already, centred in the label's box: give the box equal room/u,
  )
})

test('centred-pixels fails a box centred off whole pixels, once per kind, naming its gaps', async () => {
  const pixelDriver = children => ({
    async load() {
      return {status: 'ready', steps: [], capabilities: {changeHighlighting: 'supported', comparisonModes: ['diff']}}
    },
    async measure(call) {
      return call === 'pixels' ? children : undefined
    },
    sleep: () => Promise.resolve(),
  })
  const [passing] = await runChecks(pixelDriver([]), subject, {checks: ['centred-pixels']})
  assert.equal(passing.status, 'pass', passing.details.join('\n'))
  const off = (id, before, after) => ({
    element: `span.pk-icon[data-entity-id="${id}"]`,
    holder: 'header.band',
    axis: 'vertical',
    before,
    after,
  })
  const [failing] = await runChecks(pixelDriver([off('a', 11.5, 11.5), off('b', 9.5, 9.5)]), subject, {checks: ['centred-pixels']})
  assert.equal(failing.status, 'fail')
  assert.deepEqual(failing.details, [
    'span.pk-icon[data-entity-id="a"] sits 11.5px above and 11.5px below in header.band: centre it on whole pixels, in whole, even room (the kit\'s `pk-label` and even icons) (2 like it)',
  ])
})

test('text-breaks allows a break before an opening bracket, never inside one or a name', async () => {
  const {breaksWord} = await import('../dist/src/measure/text-breaks.js')
  // categorize|(transactions): before the bracket that opens the arguments.
  assert.equal(breaksWord('e', '(', 't', 'z'), false)
  // categorize(|transactions) and categorize(transactions|): inside the brackets.
  assert.equal(breaksWord('(', 't', 'r', 'e'), true)
  assert.equal(breaksWord('s', ')', '', 'n'), true)
  // categ|orize: inside the name.
  assert.equal(breaksWord('g', 'o', 'r', 'e'), true)
  // Base64|Encoder: after a digit, a capital a lowercase letter follows starts a word; "4C8|P" and "4|C8P" are inside one
  // code.
  assert.equal(breaksWord('4', 'E', 'n', '6'), false)
  assert.equal(breaksWord('8', 'P', ' ', 'C'), true)
  assert.equal(breaksWord('4', 'C', '8', '"'), true)
  // '3.|11': after the dot inside a version; Foo.|Bar, after a dot between words, is fine.
  assert.equal(breaksWord('.', '1', '1', '3'), true)
  assert.equal(breaksWord('.', 'B', 'a', 'o'), false)
})

test('text-breaks, kind-lines and label-lines read every view, counting like findings once', async () => {
  const loads = []
  const textDriver = (breaks, cuts, labels = []) => ({
    async load(_subject, options) {
      loads.push(options)
      return {status: 'ready', steps: [], capabilities: {changeHighlighting: 'supported', comparisonModes: ['diff', 'animated']}}
    },
    async measure(call) {
      return call === 'textBreaks' ? breaks : call === 'kindLines' ? cuts : call === 'labelLines' ? labels : undefined
    },
    sleep: () => Promise.resolve(),
  })
  const [clean] = await runChecks(textDriver([], []), subject, {checks: ['text-breaks']})
  assert.equal(clean.status, 'pass', clean.details.join('\n'))
  // The diff and phone width, then both ends of the animation.
  assert.deepEqual(
    loads.slice(1).map(options => [options.comparisonMode, options.width, options.progress]),
    [
      ['diff', undefined, 1],
      ['diff', 390, 1],
      ['animated', undefined, 0],
      ['animated', undefined, 1],
    ],
  )
  const broken = {element: 'g.graph-node[data-entity-id="a"]', text: 'OrderFulfil|lmentService'}
  const [breaks] = await runChecks(textDriver([broken], []), subject, {checks: ['text-breaks']})
  assert.equal(breaks.status, 'fail')
  assert.equal(breaks.details.length, 1)
  assert.match(
    breaks.details[0],
    /^In the diff: g\.graph-node\[data-entity-id="a"\] breaks a line inside a word, at "OrderFulfil\|lmentService".*\(4 like it\)$/u,
  )
  const [cuts] = await runChecks(
    textDriver(
      [],
      [
        {element: 'g.graph-node[data-entity-id="a"]', kind: '…dency', cut: 'start'},
        {element: 'g.graph-node[data-entity-id="b"]', kind: 'Depend…', cut: 'before-note', note: 'Inferred'},
      ],
    ),
    subject,
    {checks: ['kind-lines']},
  )
  assert.equal(cuts.status, 'fail')
  assert.match(cuts.details[0], /cuts its kind at its start \("…dency"\)/u)
  assert.match(cuts.details[1], /cuts its kind \("Depend…"\) while its note \("Inferred"\) still shows/u)
  const [labels] = await runChecks(
    textDriver(
      [],
      [],
      [{element: 'li[data-entity-id="event"]', label: 'handled by', value: 'OrderCancelled DomainEventHandler', offset: -39}],
    ),
    subject,
    {checks: ['label-lines']},
  )
  assert.equal(labels.status, 'fail')
  assert.match(labels.details[0], /draws the name "handled by" 39px below the first line of its value "OrderCancelled DomainEventHandler"/u)
})

test("wrap-before-cut's break opportunities are the kit's, and a middle cut is read on both sides", async () => {
  const {breakOpportunities, couldWrap} = await import('../dist/src/measure/text-cuts/shared.js')
  // As the kit's `textBreaks` (its wrap tests): an acronym's end and a word after digits, no break inside a version's
  // number or before a closing bracket.
  assert.deepEqual(breakOpportunities('HTTPServer'), [4])
  assert.deepEqual(breakOpportunities('Base64Encoder'), [6])
  assert.deepEqual(breakOpportunities('v2Beta'), [2])
  assert.deepEqual(breakOpportunities('IClock'), [])
  assert.deepEqual(breakOpportunities("'3.11'"), [])
  assert.deepEqual(breakOpportunities('f(a_)'), [1])
  // None inside an opaque hash, though it mixes cases (the kit's hash rule); a short run is a camelCase word.
  assert.deepEqual(breakOpportunities('aAbB'.repeat(16)), [])
  assert.deepEqual(breakOpportunities(`digest: ${'aAbB'.repeat(16)}`), [8])
  assert.deepEqual(breakOpportunities('aAbB'), [1, 3])
  // A middle cut (`cutKeepingEnd`) could wrap where its end could, though its start is one word.
  assert.equal(couldWrap('Refresh…missing episodes'), true)
  assert.equal(couldWrap('Supercalifragilistic…'), false)
})

test('wrap-before-cut reads every view and says how to wrap a cut title', async () => {
  const cutDriver = cuts => ({
    async load() {
      return {status: 'ready', steps: [], capabilities: {changeHighlighting: 'supported', comparisonModes: ['diff', 'animated']}}
    },
    async measure(call) {
      return call === 'textCuts' ? cuts : undefined
    },
    sleep: () => Promise.resolve(),
  })
  const [clean] = await runChecks(cutDriver([]), subject, {checks: ['wrap-before-cut']})
  assert.equal(clean.status, 'pass', clean.details.join('\n'))
  const [cut] = await runChecks(
    cutDriver([
      {element: 'g.graph-node[data-entity-id="refresh"]', text: 'Refresh upcoming and miss…', lines: 1},
      {element: 'g.graph-node[data-entity-id="db"]', text: 'Optimize the…', lines: 2},
    ]),
    subject,
    {checks: ['wrap-before-cut']},
  )
  assert.equal(cut.status, 'fail')
  assert.match(
    cut.details[0],
    /^In the diff: g\.graph-node\[data-entity-id="refresh"\] cuts "Refresh upcoming and miss…" on one line, though it could wrap between its words/u,
  )
  assert.match(cut.details[1], /cuts "Optimize the…" on its 2 lines, though it could wrap onto 3/u)
})

test("subject-icons reads every view, and the probe's subjects are the SDK's", async () => {
  const {subjectIcons} = await import('../dist/src/measure/subject-icons.js')
  const {subjectIconNames} = await import('@githubnext/projections-renderer-sdk/protocol')
  assert.deepEqual(subjectIcons, [...subjectIconNames])
  const iconDriver = placements => ({
    async load() {
      return {status: 'ready', steps: [], capabilities: {changeHighlighting: 'supported', comparisonModes: ['diff', 'animated']}}
    },
    async measure(call) {
      return call === 'subjectIcons' ? placements : undefined
    },
    sleep: () => Promise.resolve(),
  })
  const [clean] = await runChecks(iconDriver([]), subject, {checks: ['subject-icons']})
  assert.equal(clean.status, 'pass', clean.details.join('\n'))
  const [misplaced] = await runChecks(
    iconDriver([
      {element: 'li.pk-entity-card[data-entity-id="a"]', icon: 'job', problem: 'exposed'},
      {element: 'li.pk-entity-card[data-entity-id="b"]', icon: 'package', problem: 'wordless'},
      {element: 'tr.row[data-entity-id="c"]', icon: 'table', problem: 'row'},
    ]),
    subject,
    {checks: ['subject-icons']},
  )
  assert.equal(misplaced.status, 'fail')
  assert.match(misplaced.details[0], /shows the job icon to assistive technology: mark it aria-hidden="true"/u)
  assert.match(misplaced.details[1], /shows the package icon with no word beside it/u)
  assert.match(misplaced.details[2], /shows the table icon in a row, cell, chip, value or status/u)
})

test('nested-accents fails a change color inside another, and lets an item keep its own emphasis', async () => {
  const paint = (painted, family, property, entity) => ({element: painted, family, property, ...(entity ? {entity} : {})})
  const accentDriver = nestings => ({
    async load() {
      return {status: 'ready', steps: [], capabilities: {changeHighlighting: 'supported', comparisonModes: ['diff']}}
    },
    async measure(call) {
      return call === 'accents' ? nestings : undefined
    },
    sleep: () => Promise.resolve(),
  })
  const card = paint('li.card[data-entity-id="a"]', 'modified', 'background-color', 'a')
  const own = [
    // Its status word and icon in its own hue, and a same-hue mark of its own entity.
    {outer: card, inner: paint('span.status', 'modified', 'color', 'a')},
    {outer: card, inner: paint('span.icon', 'modified', 'background-color', 'a')},
  ]
  const [passing] = await runChecks(accentDriver(own), subject, {checks: ['nested-accents']})
  assert.equal(passing.status, 'pass', passing.details.join('\n'))
  const [failing] = await runChecks(
    accentDriver([
      ...own,
      {outer: card, inner: paint('ins.pill', 'added', 'background-color', 'a')},
      {outer: card, inner: paint('del.pill', 'removed', 'color')},
      // Another entity's surface or text in the same hue nests too.
      {outer: card, inner: paint('span.row[data-entity-id="b"]', 'modified', 'background-color', 'b')},
      {outer: card, inner: paint('span.name', 'modified', 'color', 'b')},
    ]),
    subject,
    {checks: ['nested-accents']},
  )
  assert.equal(failing.status, 'fail')
  assert.deepEqual(failing.details, [
    'In the diff: ins.pill (added background-color) is drawn inside li.card[data-entity-id="a"] (modified background-color)',
    'In the diff: del.pill (removed color) is drawn inside li.card[data-entity-id="a"] (modified background-color)',
    'In the diff: span.row[data-entity-id="b"] (modified background-color) is drawn inside li.card[data-entity-id="a"] (modified background-color)',
    'In the diff: span.name (modified color) is drawn inside li.card[data-entity-id="a"] (modified background-color)',
  ])
})

test('link-routes reports a link drawn across cards, and skips a renderer that routes none', async () => {
  const routesDriver = measurement => ({
    async load() {
      return {status: 'ready', steps: [], capabilities: {changeHighlighting: 'supported', comparisonModes: ['diff']}}
    },
    async measure(call) {
      return call === 'routes' ? measurement : undefined
    },
    sleep: () => Promise.resolve(),
  })
  const [clear] = await runChecks(routesDriver({count: 3, crossing: []}), subject, {checks: ['link-routes']})
  assert.equal(clear.status, 'pass', clear.details.join('\n'))
  const [crossing] = await runChecks(routesDriver({count: 3, crossing: [{id: 'orders->payments', crosses: ['cache', 'audit']}]}), subject, {
    checks: ['link-routes'],
  })
  assert.equal(crossing.status, 'fail')
  assert.match(crossing.details[0], /^In the diff, no route around the cards exists for orders->payments: it is drawn across cache, audit/u)
  const [none] = await runChecks(routesDriver({count: 0, crossing: []}), subject, {checks: ['link-routes']})
  assert.equal(none.status, 'skip')
  // A probe without the routes call skips, rather than failing the run.
  const [unmeasured] = await runChecks(routesDriver(undefined), subject, {checks: ['link-routes']})
  assert.equal(unmeasured.status, 'skip')
  assert.match(unmeasured.details.join('\n'), /doesn't measure link routes/u)
})

test('link-craft reports links that crowd their arrowheads or the boundaries round cards', async () => {
  const routesDriver = measurement => ({
    async load() {
      return {status: 'ready', steps: [], capabilities: {changeHighlighting: 'supported', comparisonModes: ['diff']}}
    },
    async measure(call) {
      return call === 'routes' ? measurement : undefined
    },
    sleep: () => Promise.resolve(),
  })
  const [clear] = await runChecks(routesDriver({count: 2, crossing: [], craft: []}), subject, {checks: ['link-craft']})
  assert.equal(clear.status, 'pass', clear.details.join('\n'))
  const craft = [
    {id: 'app->contracts', approach: 3.5, crowded: ['providers'], along: [{boundary: 'app', length: 140}]},
    {id: 'ext->model', headings: ['runtime'], through: ['runtime'], corners: ['foundations']},
  ]
  const [crowded] = await runChecks(routesDriver({count: 2, crossing: [], craft}), subject, {checks: ['link-craft']})
  assert.equal(crowded.status, 'fail')
  const lines = crowded.details.filter(line => line.startsWith('In the diff'))
  assert.deepEqual(
    lines.map(line => line.split(':')[0]),
    [
      'In the diff, app->contracts bends 3.5px behind its arrowhead',
      'In the diff, app->contracts crosses the outline of providers less than 8px behind its arrowhead',
      'In the diff, app->contracts runs along the outline of app for 140px (more than 12px)',
      'In the diff, ext->model crosses the outline of foundations within 12px of a corner',
      'In the diff, ext->model crosses the heading of runtime',
      'In the diff, ext->model passes through runtime, which holds neither of its ends',
    ],
  )
  const [none] = await runChecks(routesDriver({count: 0, crossing: []}), subject, {checks: ['link-craft']})
  assert.equal(none.status, 'skip')
  // A probe that measures routes but not how they meet boundaries skips, rather than passing what it never measured.
  const [unmeasured] = await runChecks(routesDriver({count: 2, crossing: []}), subject, {checks: ['link-craft']})
  assert.equal(unmeasured.status, 'skip')
})

test('link-craft reads the routes link-routes measured in the same views, without loading or measuring them again', async () => {
  const counting = () => {
    const calls = {load: 0, routes: 0}
    const driver = {
      async load() {
        calls.load++
        return {status: 'ready', steps: [], capabilities: {changeHighlighting: 'supported', comparisonModes: ['diff', 'animated']}}
      },
      async measure(call) {
        if (call === 'routes') calls.routes++
        return call === 'routes' ? {count: 1, crossing: [], craft: [{id: 'a->b', approach: 2}]} : undefined
      },
      sleep: () => Promise.resolve(),
    }
    return {calls, driver}
  }
  const alone = counting()
  await runChecks(alone.driver, subject, {checks: ['link-routes']})
  const both = counting()
  const [routes, craft] = await runChecks(both.driver, subject, {checks: ['link-routes', 'link-craft']})
  assert.equal(routes.status, 'pass')
  assert.equal(craft.status, 'fail')
  assert.deepEqual(both.calls, alone.calls)
})

test('read-only presents the subject where nothing can be selected, and reports select controls that take focus', async () => {
  const loads = []
  const readOnlyDriver = controls => ({
    async load(_subject, options) {
      loads.push(options)
      return {status: 'ready', steps: [], capabilities: {changeHighlighting: 'supported', comparisonModes: ['diff']}}
    },
    async measure(call) {
      if (call === 'entities') return ['a']
      return call === 'selectControls' ? controls : undefined
    },
    sleep: () => Promise.resolve(),
  })
  const [clear] = await runChecks(readOnlyDriver([]), subject, {checks: ['read-only']})
  assert.equal(clear.status, 'pass', clear.details.join('\n'))
  assert.ok(loads.slice(1).every(options => options.selectable === false))
  const [focusable] = await runChecks(readOnlyDriver(['button.row[data-entity-id="a"] "a"']), subject, {checks: ['read-only']})
  assert.equal(focusable.status, 'fail')
  assert.match(focusable.details[0], /^The control button\.row\[data-entity-id="a"\] "a" takes keyboard focus/u)
})

test('nested-accents measures the animation in animated mode, after the diff', async () => {
  const calls = []
  const driver = {
    async load(_subject, options) {
      calls.push(`load ${options.comparisonMode ?? 'default'} ${options.progress}`)
      return {
        status: 'ready',
        steps: [0.5, 0.75, 1],
        capabilities: {changeHighlighting: 'supported', comparisonModes: ['diff', 'animated']},
      }
    },
    async seek(progress) {
      calls.push(`seek ${progress}`)
      return {status: 'ready', steps: []}
    },
    async measure(call) {
      return call === 'accents' ? [] : undefined
    },
    sleep: () => Promise.resolve(),
  }
  const [result] = await runChecks(driver, subject, {checks: ['nested-accents']})
  assert.equal(result.status, 'pass')
  // The diff is measured first; the animation's first step is loaded in animated mode again, the next sought.
  assert.deepEqual(calls.slice(1), ['load animated 0', 'load diff 1', 'load animated 0.5', 'seek 0.75'])
})

test('a stage request the page never answers fails, naming it, the scenario and what the stage last said', async () => {
  const record = new StageRecord()
  record.scenario = 'graph/npm-express-5'
  const state = {status: 'ready', bundle: 'graph', comparisonMode: 'diff', progress: 1, rendered: 1, height: 1217, errors: []}
  assert.equal(await bounded(record, 'state', Promise.resolve(state), 1000), state)
  await assert.rejects(
    bounded(record, 'measure(settle)', new Promise(noop), 50),
    error =>
      /didn't answer measure\(settle\) for graph\/npm-express-5 within 0\.05 s/u.test(error.message) &&
      /status ready, renderer graph, diff, progress 1, painted 1, asked for 1217px; it last answered state/u.test(error.message),
  )
})

/** A page that emits Playwright's frame events, in an engine named `engine`. */
function fakePage(engine) {
  const listeners = {frameattached: [], framenavigated: []}
  const main = {name: 'main'}
  return {
    main,
    on: (event, listener) => listeners[event].push(listener),
    mainFrame: () => main,
    context: () => ({browser: () => ({browserType: () => ({name: () => engine})})}),
    emit: (event, frame) => listeners[event].forEach(listener => listener(frame)),
  }
}

test('a WebKit stage page starts over once it has started framesPerStagePage frames since it navigated', async () => {
  const {framesPerStagePage, framesSinceNavigation, stageNeedsFreshPage} = await import('../dist/playwright/frames.js')
  const webkit = fakePage('webkit')
  assert.equal(framesSinceNavigation(webkit), 0)
  for (let index = 0; index < framesPerStagePage - 1; index++) webkit.emit('frameattached', {})
  // A renderer frame navigating (to its opened document) is not the page navigating.
  webkit.emit('framenavigated', {})
  assert.equal(stageNeedsFreshPage(webkit), false)
  webkit.emit('frameattached', {})
  assert.equal(stageNeedsFreshPage(webkit), true)
  webkit.emit('framenavigated', webkit.main)
  assert.equal(framesSinceNavigation(webkit), 0)
  assert.equal(stageNeedsFreshPage(webkit), false)
  // Between check batches, any frame is one too many.
  assert.equal(stageNeedsFreshPage(webkit, 1), false)
  webkit.emit('frameattached', {})
  assert.equal(stageNeedsFreshPage(webkit, 1), true)

  const chromium = fakePage('chromium')
  framesSinceNavigation(chromium)
  for (let index = 0; index < framesPerStagePage * 4; index++) chromium.emit('frameattached', {})
  assert.equal(stageNeedsFreshPage(chromium), false)
})

test('a paint difference names the part only one side draws, when the parts they share agree', async () => {
  const {difference} = await import('../dist/src/checks/comparison/support.js')
  const sample = paint => ({key: 'a', id: 'a', box: [0, 0, 10, 10], opacity: 1, paint, text: 'a', parts: [], categories: {}})
  // measure/paint.ts's 18 properties, then the alpha.
  const part = (tag, background) => `${tag}:rgb(0, 0, 0)|${background}|${Array.from({length: 16}, () => 'none').join('|')}|1.00`
  const card = part('DIV', 'rgb(255, 255, 255)')
  const room = part('SPAN', 'rgb(9, 105, 218)')
  assert.equal(
    difference(sample(card), sample(`${card};${room}`)),
    'its paint changes: it draws 2 painted parts instead of 1, adding span 1 (color: rgb(0, 0, 0), background-color: rgb(9, 105, 218), opacity: 1.00)',
  )
  assert.match(difference(sample(`${card};${room}`), sample(card)), /instead of 2, dropping span 1 \(/u)
  assert.equal(
    difference(sample(card), sample(part('DIV', 'rgb(1, 1, 1)'))),
    'its paint changes (div 0: background-color: rgb(255, 255, 255) → rgb(1, 1, 1))',
  )
})

test('stage-overflow measures each stage width, in the diff and through the animation; phone-overflow only the phone', async () => {
  const overflow = load =>
    load.width === 748
      ? {scrollWidth: 812, clientWidth: 748, offenders: ['div.cards']}
      : {scrollWidth: 300, clientWidth: 300, offenders: []}
  const {driver, loads} = fakeDriver(['diff', 'animated'], {overflow})
  const [stage, phone] = await runChecks(driver, subject, {checks: ['stage-overflow', 'phone-overflow']})
  assert.equal(phone.status, 'pass')
  assert.equal(stage.status, 'fail')
  assert.equal(stage.details.length, 4)
  assert.match(stage.details[0], /^At the diff and 748px, the document is 812px wide for a 748px viewport: div\.cards\.$/u)
  assert.ok(stage.details.every(detail => detail.includes('748px')))
  assert.deepEqual([...new Set(loads.map(load => load.width).filter(width => width !== undefined))], [1280, 748, 390])
  const [narrow] = await runChecks(fakeDriver(['diff'], {overflow}).driver, subject, {checks: ['stage-overflow'], stageWidths: [1000]})
  assert.equal(narrow.status, 'pass')
})

test('stage-overflow measures the held panes of a renderer without an animation; phone-overflow keeps its progresses', async () => {
  const overflow = load =>
    load.pane === 'after' && load.width === 1280
      ? {scrollWidth: 1400, clientWidth: 1280, offenders: ['table.wide']}
      : {scrollWidth: 300, clientWidth: 300, offenders: []}
  const {driver, loads} = fakeDriver(['side-by-side', 'diff'], {overflow})
  const [stage, phone] = await runChecks(driver, subject, {checks: ['stage-overflow', 'phone-overflow']})
  assert.equal(stage.status, 'fail')
  assert.deepEqual(stage.details, ['At the held After pane and 1280px, the document is 1400px wide for a 1280px viewport: table.wide.'])
  assert.ok(loads.some(load => load.pane === 'before' && load.highlighting === 1 && load.comparisonMode === 'side-by-side'))
  assert.equal(phone.status, 'pass')
  assert.ok(!loads.some(load => load.width === 390 && load.pane !== undefined))
})

test('runChecks names the checks when asked for one that does not exist', async () => {
  await assert.rejects(
    runChecks({}, {mode: 'extraction'}, {checks: ['opens-fitted', 'no-such-check']}),
    /No renderer check is named no-such-check; the checks are neutral-endpoints, /u,
  )
})

test('status-text fails a row in view whose status words are drawn out of view', async () => {
  const textDriver = texts => ({
    async load() {
      return {status: 'ready', steps: [], capabilities: {changeHighlighting: 'supported', comparisonModes: ['diff']}}
    },
    async measure(call) {
      return call === 'statusText' ? texts : undefined
    },
    sleep: () => Promise.resolve(),
  })
  // A table whose long cell pushed its Change column past the frame: the row says Added only past the edge.
  const [pushed] = await runChecks(textDriver([{id: 'a', text: 'a Added', outOfView: ['Added']}]), subject, {checks: ['status-text']})
  assert.equal(pushed.status, 'fail')
  assert.match(pushed.details[0], /^In the diff, the added "a" is in view but its status \("Added"\) is drawn out of view/u)
  const [shown] = await runChecks(textDriver([{id: 'a', text: 'a Added'}]), subject, {checks: ['status-text']})
  assert.equal(shown.status, 'pass', shown.details.join('\n'))
})

test('status-text expects status after a step only from what that step changes, not the ends of its relationships', async () => {
  // The scaffold's split scenario (`projections init --renderer custom`), with the steps the default comparator gives
  // it: removing checkout's call to billing touches checkout, whose own change (its owner) comes in step 2.
  const service = (id, data) => ({id, kind: 'service', label: id, ...(data ? {data} : {})})
  const calls = (from, to) => ({id: `calls:${from}->${to}`, kind: 'calls', from: `service:${from}`, to: `service:${to}`})
  const change = (id, collection, status) => ({
    id,
    collection,
    before: status === 'added' ? [] : [id],
    after: status === 'removed' ? [] : [id],
    status,
    correspondence: status === 'modified' ? 'exact' : 'none',
  })
  const split = {
    mode: 'comparison',
    before: {
      protocolVersion: 0,
      schema: 'graph/v0',
      entities: [service('service:checkout', {owner: 'web'}), service('service:billing'), service('service:orders')],
      relationships: [calls('checkout', 'billing'), calls('checkout', 'orders')],
    },
    after: {
      protocolVersion: 0,
      schema: 'graph/v0',
      entities: [service('service:checkout', {owner: 'payments'}), service('service:orders'), service('service:payments')],
      relationships: [calls('checkout', 'orders'), calls('checkout', 'payments')],
    },
    comparison: {
      protocolVersion: 0,
      changes: [
        change('service:billing', 'entities', 'removed'),
        change('service:checkout', 'entities', 'modified'),
        change('service:payments', 'entities', 'added'),
        change('calls:checkout->billing', 'relationships', 'removed'),
        change('calls:checkout->payments', 'relationships', 'added'),
      ],
      steps: [
        {changes: ['service:billing', 'calls:checkout->billing']},
        {changes: ['service:checkout']},
        {changes: ['service:payments', 'calls:checkout->payments']},
      ],
    },
  }
  // A table, as the kit's DataTable draws it: every row always, each stating its status once its own step has played.
  const stepOf = {'service:billing': 0, 'service:checkout': 1, 'service:payments': 2}
  const words = {'service:billing': 'Removed', 'service:checkout': 'Modified', 'service:payments': 'Added'}
  let progress = 0
  const table = {
    async load(_subject, options) {
      progress = options.progress
      return {status: 'ready', steps: [0.25, 0.5, 0.75, 1], capabilities: {changeHighlighting: 'supported', comparisonModes: ['animated']}}
    },
    async seek(next) {
      progress = next
      return {status: 'ready', steps: [0.25, 0.5, 0.75, 1]}
    },
    async measure(call) {
      if (call !== 'statusText') return undefined
      const played = Math.round(progress / 0.25) - 1
      return ['service:billing', 'service:checkout', 'service:orders', 'service:payments'].map(id => ({
        id,
        text: stepOf[id] !== undefined && stepOf[id] <= played ? `${id} ${words[id]}` : id,
      }))
    },
    sleep: () => Promise.resolve(),
  }
  const [result] = await runChecks(table, split, {checks: ['status-text']})
  assert.equal(result.status, 'pass', result.details.join('\n'))
})

test('changes-shown fails a modified item drawn without what changed, and passes by what no one reads', async () => {
  const entity = (id, data, label = id) => ({id, kind: 'job', label, data})
  const modified = id => ({id, collection: 'entities', before: [id], after: [id], status: 'modified', correspondence: 'exact'})
  const changes = {
    mode: 'comparison',
    before: {
      protocolVersion: 0,
      schema: 'graph/v0',
      entities: [
        entity('test', {timeout: 30}),
        entity('lint', {line: 4}),
        entity('pinned', {version: '1.2'}),
        entity('timed', {metrics: {duration: 10, count: 1}}),
        entity('steady', {metrics: {duration: 10, count: 1}}),
        entity('folded', {version: '1.0'}),
        entity('banded', {version: '1.0'}),
      ],
      relationships: [],
    },
    after: {
      protocolVersion: 0,
      schema: 'graph/v0',
      entities: [
        entity('test', {timeout: 60}),
        entity('lint', {line: 9}),
        entity('pinned', {version: '1.3'}),
        entity('timed', {metrics: {duration: 11, count: 2}}),
        entity('steady', {metrics: {duration: 12, count: 3}}),
        entity('folded', {version: '2.0'}),
        entity('banded', {version: '2.0'}),
      ],
      relationships: [],
    },
    comparison: {
      protocolVersion: 0,
      changes: [
        modified('test'),
        // A difference within its tolerance isn't a change a person reads.
        {...modified('lint'), varied: [{path: '/data/line', within: true}]},
        modified('pinned'),
        // A tolerated leaf doesn't excuse another that changed beyond it.
        {...modified('timed'), varied: [{path: '/data/metrics/duration', within: true}]},
        // A judgment on the whole object covers its leaves.
        {...modified('steady'), varied: [{path: '/data/metrics', within: true}]},
        // Drawn only in another item's card (a dependency folded into its dependent), or in a fold of its own.
        modified('folded'),
        modified('banded'),
      ],
      steps: [{changes: ['test', 'lint', 'pinned', 'timed', 'steady', 'folded', 'banded']}],
    },
  }
  const asked = []
  const shownDriver = shown => ({
    async load() {
      return {status: 'ready', steps: [], capabilities: {changeHighlighting: 'supported', comparisonModes: ['diff']}}
    },
    async measure(call, ids) {
      if (call !== 'changedValues') return undefined
      asked.push(ids)
      const through = {folded: ['test'], banded: ['pk-fold:banded']}
      return ids.map(id => ({id, drawn: id !== 'pinned', shown: shown.includes(id), ...(through[id] ? {through: through[id]} : {})}))
    },
    sleep: () => Promise.resolve(),
  })
  const [failing] = await runChecks(shownDriver([]), changes, {checks: ['changes-shown']})
  assert.equal(failing.status, 'fail')
  assert.deepEqual(asked[0], ['test', 'pinned', 'timed', 'folded', 'banded'], 'only what a person reads changed')
  // The undrawn item is diff-changes' to report.
  assert.deepEqual(failing.details, [
    'The modified item "test" doesn\'t show what changed (timeout): mark it with its old and new values (the kit\'s ValueChange, or <del> and <ins>) or the members its list gained and lost (data-projections-changed-value).',
    'The modified item "timed" doesn\'t show what changed (metrics): mark it with its old and new values (the kit\'s ValueChange, or <del> and <ins>) or the members its list gained and lost (data-projections-changed-value).',
    // A fold standing for it alone is it, drawn: its change is the fold's to show.
    'The modified item "banded" doesn\'t show what changed (version): mark it with its old and new values (the kit\'s ValueChange, or <del> and <ins>) or the members its list gained and lost (data-projections-changed-value).',
  ])
  const [passing] = await runChecks(shownDriver(['test', 'timed', 'banded']), changes, {checks: ['changes-shown']})
  assert.equal(passing.status, 'pass', passing.details.join('\n'))
  const [skipped] = await runChecks(shownDriver([]), subject, {checks: ['changes-shown']})
  assert.equal(skipped.status, 'skip')
})

test('drawn-reported fails a renderer that painted without saying what it draws, whatever it says it draws', async () => {
  const one = {protocolVersion: 0, schema: 'graph/v0', entities: [{id: 'a', kind: 'item', label: 'a'}], relationships: []}
  const comparison = {
    protocolVersion: 0,
    changes: [{id: 'a', collection: 'entities', before: [], after: ['a'], status: 'added', correspondence: 'none'}],
    steps: [{changes: ['a']}],
  }
  const changed = {mode: 'comparison', before: {...one, entities: []}, after: one, comparison}
  const run = async (presented, drawn, comparisonModes = ['diff', 'animated']) => {
    const driver = {
      load: async () => ({status: 'ready', capabilities: {changeHighlighting: 'supported', comparisonModes}, ...(drawn ? {drawn} : {})}),
      seek: async () => ({}),
      measure: async () => [],
      sleep: async () => undefined,
      state: async () => ({}),
    }
    const [result] = await runChecks(driver, presented, {checks: ['drawn-reported']})
    return result
  }
  assert.equal((await run(changed, {items: 3, changes: 1})).status, 'pass')
  const silent = await run(changed, undefined)
  assert.equal(silent.status, 'fail')
  assert.match(silent.details[0], /acknowledged painting without saying what it draws/u)
  // A bundle built with an SDK before renderers said what they draw is the likely cause; rebuilding it is the fix.
  assert.match(
    silent.details[0],
    /built with a renderer SDK before 0\.4\.0, which didn't send it: rebuild the bundle against the current SDK/u,
  )
  assert.equal((await run(changed, undefined, ['animated'])).status, 'fail')
  // A view that aggregates can rightly draw no change for a comparison that has some.
  assert.equal((await run(changed, {items: 3, changes: 0})).status, 'pass')
  // One revision may draw changes it holds, such as a gallery's sample pictures.
  assert.equal((await run({mode: 'extraction', extraction: one}, {items: 1, changes: 1})).status, 'pass')
  assert.equal((await run({mode: 'extraction', extraction: one}, {items: 0, changes: 0})).status, 'pass')
  assert.equal((await run({mode: 'extraction', extraction: one}, undefined)).status, 'fail')
})

test('extraction-status presents the After alone and names status room it reserves', async () => {
  const roomDriver = room => {
    const loaded = []
    return {
      loaded,
      load: async loadedSubject => {
        loaded.push(loadedSubject.mode)
        return {status: 'ready', capabilities: {changeHighlighting: 'supported', comparisonModes: ['diff']}}
      },
      measure: async call => (call === 'statusRoom' ? room : undefined),
      sleep: () => Promise.resolve(),
    }
  }
  const clean = roomDriver([])
  assert.equal((await runChecks(clean, subject, {checks: ['extraction-status']}))[0].status, 'pass')
  assert.ok(clean.loaded.slice(1).every(mode => mode === 'extraction'))
  const reserved = roomDriver(['li.pk-entity-card[data-entity-id="a"] (1230×18px)', 'li.pk-entity-card[data-entity-id="b"] (1230×18px)'])
  const [failing] = await runChecks(reserved, subject, {checks: ['extraction-status']})
  assert.equal(failing.status, 'fail')
  assert.equal(failing.details.length, 2)
  assert.match(
    failing.details[0],
    /^At full width, in a single extraction, li\.pk-entity-card\[data-entity-id="a"\] .* reserves room for a change status .* \(2 like it\)$/u,
  )
  assert.match(failing.details[1], /^At 390px/u)
})

test('card-insets passes equal insets and names a card with more room at its foot, in the extraction and the diff', async () => {
  const loaded = []
  const insetDriver = (cards, comparisonModes = ['diff']) => ({
    load: async (loadedSubject, {comparisonMode, width}) => {
      loaded.push(`${loadedSubject.mode} ${comparisonMode ?? '-'} ${width ?? 'full'}`)
      return {status: 'ready', capabilities: {changeHighlighting: 'supported', comparisonModes}}
    },
    measure: async call => (call === 'cardInsets' ? cards : undefined),
    sleep: () => Promise.resolve(),
  })
  const even = [{card: 'li.pk-entity-card[data-entity-id="a"]', top: 8, bottom: 8.5}]
  assert.equal((await runChecks(insetDriver(even), subject, {checks: ['card-insets']}))[0].status, 'pass')
  // A comparison's cards are measured alone (its After) and in the diff, where a view's own notes appear.
  assert.deepEqual(loaded.slice(-4), ['extraction - full', 'extraction - 390', 'comparison diff full', 'comparison diff 390'])
  // A renderer without a diff is measured in its extraction alone.
  loaded.length = 0
  assert.equal((await runChecks(insetDriver(even, ['animated']), subject, {checks: ['card-insets']}))[0].status, 'pass')
  assert.ok(loaded.every(entry => !entry.includes('diff')))
  const footed = [
    {card: 'li.pk-entity-card[data-entity-id="a"]', top: 8, bottom: 38},
    {card: 'li.pk-entity-card[data-entity-id="b"]', top: 8, bottom: 38},
  ]
  const [failing] = await runChecks(insetDriver(footed), subject, {checks: ['card-insets']})
  assert.equal(failing.status, 'fail')
  assert.equal(failing.details.length, 4)
  assert.match(
    failing.details[0],
    /^At full width, li\.pk-entity-card\[data-entity-id="a"\]'s content is 8px below its top edge but 38px above its bottom .* \(2 like it\)$/u,
  )
  assert.match(failing.details[2], /^At full width in the diff, /u)
})

test('header-counts holds a counted header to the rows it lists in the diff and each pane, and skips without one', async () => {
  const countDriver = headers => {
    const loaded = []
    return {
      loaded,
      load: async (_, options) => {
        loaded.push(options.pane ?? options.comparisonMode ?? 'extraction')
        return {status: 'ready', capabilities: {changeHighlighting: 'supported', comparisonModes: ['diff', 'side-by-side']}}
      },
      measure: async call => (call === 'headerCounts' ? headers(loaded.at(-1)) : undefined),
      sleep: () => Promise.resolve(),
    }
  }
  const section = (count, listed) => ({element: 'section.pk-group', title: 'Declarations', count, label: String(count), listed})
  const matching = countDriver(() => [section(6, 6)])
  assert.equal((await runChecks(matching, subject, {checks: ['header-counts']}))[0].status, 'pass')
  assert.deepEqual(matching.loaded.slice(1), ['diff', 'before', 'after'])
  // The diff lists both revisions' rows while the header counts After's.
  const [failing] = await runChecks(
    countDriver(where => [section(4, where === 'diff' ? 6 : 4)]),
    subject,
    {checks: ['header-counts']},
  )
  assert.equal(failing.status, 'fail')
  assert.deepEqual(failing.details.length, 1)
  assert.match(failing.details[0], /^In the diff, "Declarations" \(section\.pk-group\) counts 4 but visibly lists 6: /u)
  const [mislabelled] = await runChecks(
    countDriver(() => [{...section(6, 6), label: '4'}]),
    subject,
    {checks: ['header-counts']},
  )
  assert.match(mislabelled.details[0], /declares a count of 6 but its label reads "4"/u)
  assert.equal(
    (
      await runChecks(
        countDriver(() => []),
        subject,
        {checks: ['header-counts']},
      )
    )[0].status,
    'skip',
  )
  // A renderer that counts nothing in the diff isn't loaded again for its panes.
  const none = countDriver(() => [])
  await runChecks(none, subject, {checks: ['header-counts']})
  assert.deepEqual(none.loaded.slice(1), ['diff'])
  // A list cut short reads "1 of 2", of the items it names, each one the documents have, its rows among them.
  const cut = {...section(1, 1), label: '1 of 2', total: 2, source: ['a', 'b'], listedIds: ['a']}
  assert.equal(
    (
      await runChecks(
        countDriver(() => [cut]),
        subject,
        {checks: ['header-counts']},
      )
    )[0].status,
    'pass',
  )
  const [wrong] = await runChecks(
    countDriver(() => [{...cut, label: '1', total: 3, source: ['a', 'b', 'ghost'], listedIds: ['a', 'stray']}]),
    subject,
    {checks: ['header-counts']},
  )
  assert.equal(wrong.status, 'fail')
  const details = wrong.details.join('\n')
  assert.match(details, /neither document has: ghost/u)
  assert.match(details, /not among the items it is cut from: stray/u)
  assert.match(details, /declares a count of "1 of 3" but its label reads "1"/u)
})

test('scope-hidden fails an item drawn beyond the Changes scope that the renderer does not report, and passes once it does', async () => {
  // b is unchanged, between two changes, a lone row a list keeps drawn; the Changes scope here shows only the changes.
  const ids = ['a', 'b', 'c']
  const comparison = {
    mode: 'comparison',
    before: extraction(['b']),
    after: extraction(ids),
    comparison: {
      protocolVersion: 0,
      changes: ['a', 'c'].map(id => ({id, collection: 'entities', before: [], after: [id], status: 'added', correspondence: 'exact'})),
      steps: [{changes: ['a', 'c']}],
    },
  }
  const scopeDriver = reported => {
    const filters = []
    return {
      filters,
      load: async (_, options) => {
        filters.push(options.filter)
        return {status: 'ready', capabilities: {changeHighlighting: 'supported', comparisonModes: ['diff'], changesScope: true}}
      },
      state: async () => ({status: 'ready', ...(reported ? {scopeContext: reported} : {})}),
      measure: async call => (call === 'entities' ? ids : undefined),
      sleep: () => Promise.resolve(),
    }
  }
  const silent = scopeDriver(undefined)
  const [failing] = await runChecks(silent, comparison, {checks: ['scope-hidden']})
  assert.equal(failing.status, 'fail')
  assert.match(failing.details[0], /^In the diff, in the Changes scope, the renderer draws 1 item .* hidden: b\./u)
  assert.equal(silent.filters.at(-1).changesOnly, true)
  assert.equal((await runChecks(scopeDriver(['b']), comparison, {checks: ['scope-hidden']}))[0].status, 'pass')
  assert.equal(
    (await runChecks(scopeDriver(undefined), {mode: 'extraction', extraction: subject.after}, {checks: ['scope-hidden']}))[0].status,
    'skip',
  )
})

test('a measurement the renderer document never answers leaves its check inconclusive, not failed', async () => {
  const {driver} = fakeDriver(['diff'])
  const unanswered = {
    ...driver,
    measure: call => Promise.reject(new ProbeUnanswered(call, 10_000)),
  }
  const events = []
  const [result] = await runChecks(unanswered, subject, {
    checks: ['stage-overflow'],
    onStart: id => events.push(`start ${id}`),
    onLoaded: ms => events.push(`loaded ${typeof ms}`),
  })
  assert.equal(result.status, 'inconclusive')
  assert.match(result.details[0], /didn't answer \S+ within 10 s/u)
  // A copy of the error from another bundle is told by its name.
  const copied = Object.assign(new Error("The check probe didn't answer settle"), {name: 'ProbeUnanswered'})
  const [another] = await runChecks({...driver, measure: () => Promise.reject(copied)}, subject, {checks: ['stage-overflow']})
  assert.equal(another.status, 'inconclusive')
  assert.deepEqual(events, ['loaded number', 'start stage-overflow'])
})

test('neutral-endpoints lists a unit drawn in a form both revisions share as exempt, with its reason, and fails any other', async () => {
  const sample = (paint, unionForm) => ({
    key: 'b',
    id: 'b',
    box: [0, 0, 10, 10],
    opacity: 1,
    paint,
    text: 'b',
    parts: [],
    categories: {},
    ...(unionForm ? {unionForm} : {}),
  })
  // The comparison draws b taller at its endpoints than an unchanged comparison does.
  const endpointDriver = unionForm => {
    let unchanged = false
    return {
      async load(loaded) {
        unchanged = loaded.comparison !== subject.comparison
        return {status: 'ready', steps: [], capabilities: {changeHighlighting: 'supported', comparisonModes: ['animated']}}
      },
      async compare() {
        return {protocolVersion: 0, changes: [], steps: []}
      },
      async measure(call) {
        return call === 'samples' ? [sample(unchanged ? 'rect:short' : 'rect:tall', unionForm)] : undefined
      },
      sleep: () => Promise.resolve(),
    }
  }
  const [exempt] = await runChecks(endpointDriver('rows of both revisions'), subject, {checks: ['neutral-endpoints']})
  assert.equal(exempt.status, 'pass', exempt.details.join('\n'))
  assert.match(exempt.details[0], /^Exempt \(union form: rows of both revisions\) "b" at Before \(progress 0\): /u)
  const [emphasized] = await runChecks(endpointDriver(undefined), subject, {checks: ['neutral-endpoints']})
  assert.equal(emphasized.status, 'fail')
  assert.match(emphasized.details[0], /"b" is emphasized/u)
})

test("a built-in renderer's own craft isn't checked against a definition, unless the run names it", () => {
  // `projections check` of a definition that names a built-in renderer: code-font is the built-in harness's to run.
  assert.ok(!selectedChecks({builtInRenderer: true}).includes('code-font'))
  assert.equal(selectedChecks({builtInRenderer: true}).length, allChecks.length - 1)
  assert.deepEqual(selectedChecks({}), allChecks)
  // The harness names it, and so does `projections check --only code-font`.
  assert.deepEqual(selectedChecks({builtInRenderer: true, checks: ['code-font']}), ['code-font'])
})

test('stage-frame names an edge around the stage, a nested scroller and a tall item revealed past its start', async () => {
  const frameDriver = ({framing = [], scrollers = [], target = null, tall = true, top = 12, selectedFraming = framing}) => {
    const selections = []
    return {
      selections,
      load: async () => ({status: 'ready', capabilities: {changeHighlighting: 'supported', comparisonModes: ['diff']}}),
      measure: async call => {
        if (call === 'stageFrame') return {framing: selections.at(-1) ? selectedFraming : framing, scrollers}
        if (call === 'revealTarget') return target && {id: target, tall}
        if (call === 'revealed') return {top, allowance: 12}
        return undefined
      },
      select: id => void selections.push(id),
      sleep: () => Promise.resolve(),
    }
  }
  const [clean] = await runChecks(frameDriver({}), subject, {checks: ['stage-frame']})
  assert.equal(clean.status, 'pass')
  const framed = frameDriver({
    framing: ['main.view (its border, 0px and 0px from the frame’s sides)'],
    scrollers: ['div.panel (650px tall, scrolling 4000px)'],
  })
  const [boxed] = await runChecks(framed, subject, {checks: ['stage-frame']})
  assert.equal(boxed.status, 'fail')
  assert.match(boxed.details[0], /^At rest, main\.view .* draws an edge along both sides of the frame/u)
  assert.match(boxed.details[1], /^At rest, div\.panel .* scrolls vertically inside the document/u)
  // Revealed from its start: passes, and the selection is cleared again.
  const fits = frameDriver({target: 'grant:a', top: 12})
  assert.equal((await runChecks(fits, subject, {checks: ['stage-frame']}))[0].status, 'pass')
  assert.deepEqual(fits.selections, ['grant:a', null])
  // Centred, with its start above the frame: only its sides would show.
  const [centred] = await runChecks(frameDriver({target: 'grant:a', top: -807}), subject, {checks: ['stage-frame']})
  assert.equal(centred.status, 'fail')
  assert.match(
    centred.details[0],
    /selecting "grant:a" \(taller than the frame\) from the host leaves its start -807px from the frame top/u,
  )
  // A unit that fits is still selected, so a stage-wide ring drawn only on selection fails, wherever it was revealed.
  const ringed = frameDriver({
    target: 'card:a',
    tall: false,
    top: 400,
    selectedFraming: ['body (its outline, 0px and 0px from the frame’s sides)'],
  })
  const [selected] = await runChecks(ringed, subject, {checks: ['stage-frame']})
  assert.equal(selected.status, 'fail')
  assert.equal(selected.details.length, 1)
  assert.match(selected.details[0], /^With "card:a" selected, body .* draws an edge along both sides of the frame/u)
})

test('ring probes measure each state and settle once after clearing the final selection', async () => {
  const {driver} = fakeDriver(['diff'], {drawn: ['a'], capabilities: {hover: true}})
  const calls = []
  const measure = driver.measure
  let hovered
  driver.hover = id => {
    hovered = id
    calls.push(['hover', id])
  }
  driver.select = id => calls.push(['select', id])
  driver.measure = async (call, args) => {
    if (call === 'hovered') return [hovered]
    if (['ringNeutral', 'rings', 'ringFocus', 'settle'].includes(call)) calls.push([call, args])
    return measure(call, args)
  }

  const [result] = await runChecks(driver, subject, {checks: ['rings']})
  assert.equal(result.status, 'pass')
  assert.deepEqual(calls, [
    ['ringNeutral', 'a'],
    ['hover', 'a'],
    ['rings', {id: 'a', state: 'hover'}],
    ['hover', null],
    ['ringFocus', 'a'],
    ['ringNeutral', 'a'],
    ['select', 'a'],
    ['rings', {id: 'a', state: 'selected'}],
    ['select', null],
    ['settle', undefined],
  ])
})
