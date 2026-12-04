import {test} from 'node:test'
import assert from 'node:assert/strict'
import {customRendererPrefix, snapshotSettings} from '../dist/ui/snapshot/settings.js'

test('snapshot settings come from the query string, with light theme, the card frame and no explicit mode or progress by default', () => {
  assert.deepEqual(snapshotSettings('?view=snapshot'), {theme: 'light', frame: 'card', withheld: false})
  const commit = 'a'.repeat(40)
  assert.deepEqual(snapshotSettings(`?view=snapshot&theme=dark&mode=side-by-side&progress=0.25&definition=${commit}&withheld=1`), {
    theme: 'dark',
    frame: 'card',
    withheld: true,
    progress: 0.25,
    mode: 'side-by-side',
    definition: commit,
  })
  assert.equal(snapshotSettings('?progress=0').progress, 0)
  assert.equal(snapshotSettings('?definition=working-tree').definition, 'working-tree')
  // --focus, --entity and --fit become the renderers' focus.
  assert.deepEqual(snapshotSettings('?focus=changes&fit=1').focus, {on: 'changes', fit: true})
  assert.deepEqual(snapshotSettings('?entity=service%3Aapi').focus, {id: 'service:api'})
  assert.equal(snapshotSettings('?frame=none').frame, 'none')
  assert.equal(snapshotSettings('?frame=card&matte=%230d1117').matte, '#0d1117')
  assert.equal(snapshotSettings('?direction=backward').direction, -1)
  assert.equal(snapshotSettings('?direction=forward').direction, 1)
  assert.equal(snapshotSettings('?turn=80').turnFrameMs, 80)
})

test('snapshot settings reject anything the CLI never sends', () => {
  assert.throws(() => snapshotSettings('?theme=sepia'), /theme/u)
  assert.throws(() => snapshotSettings('?mode=swipe'), /mode/u)
  for (const progress of ['2', '-0.1', '', 'NaN', 'one']) assert.throws(() => snapshotSettings(`?progress=${progress}`), /progress/u)
  assert.throws(() => snapshotSettings('?definition=HEAD'), /full commit/u)
  assert.throws(() => snapshotSettings('?focus=middle'), /focus/u)
  assert.throws(() => snapshotSettings('?entity='), /entity/u)
  assert.throws(() => snapshotSettings('?frame=polaroid'), /frame/u)
  for (const matte of ['white', '#12345', '0d1117']) assert.throws(() => snapshotSettings(`?matte=${encodeURIComponent(matte)}`), /matte/u)
  assert.throws(() => snapshotSettings('?frame=none&matte=%23fff'), /matte/u)
  assert.throws(() => snapshotSettings('?direction=sideways'), /direction/u)
  for (const turn of ['0', '', 'NaN', '1001']) assert.throws(() => snapshotSettings(`?turn=${turn}`), /turn/u)
})

test('the custom renderer prefix must be a same-origin directory, and is absent when the server serves none', () => {
  const origin = 'http://127.0.0.1:4100'
  assert.equal(
    customRendererPrefix({renderers: [], customRendererBase: '/custom-renderers/ab12/'}, origin),
    `${origin}/custom-renderers/ab12/`,
  )
  assert.equal(customRendererPrefix({renderers: [], customRendererBase: null}, origin), undefined)
  assert.equal(customRendererPrefix({renderers: []}, origin), undefined)
  for (const base of ['https://example.com/x/', '/custom-renderers/ab12', '/x/?q=1', 7]) {
    assert.throws(() => customRendererPrefix({customRendererBase: base}, origin), /custom renderer base/u)
  }
})

test('an animated snapshot is painted at the progress it asked for, not where a step snapped the controller', async () => {
  const {snapshotReadiness} = await import('../dist/ui/snapshot/readiness.js')
  const capabilities = {protocolVersion: 1, comparisonModes: ['animated']}
  const pane = rendered => ({status: 'ready', capabilities, rendered, steps: [0.5], rendererErrors: [], rejected: 0, controls: []})
  const state = rendered => {
    const main = pane(rendered)
    const projection = {
      renderer: {title: 'API', url: '/api'},
      comparing: true,
      mode: 'animated',
      availableModes: ['animated'],
      progress: 0.5,
      panes: {main, before: main, after: main},
    }
    return {
      projection,
      settings: {theme: 'light', frame: 'card', withheld: false, progress: 0.4999995},
      comparing: true,
      requested: 'api',
      custom: false,
      notice: undefined,
      panes: [main],
    }
  }
  assert.equal(snapshotReadiness(state(0.5)), 'waiting')
  assert.equal(snapshotReadiness(state(0.4999995)), 'painted')
})

test("a snapshot whose renderers couldn't load says so, not that the build lacks the renderer", async () => {
  const {snapshotReadiness} = await import('../dist/ui/snapshot/readiness.js')
  const state = catalogFailure => ({
    projection: {renderer: undefined, availableModes: [], panes: {}},
    settings: {theme: 'light', frame: 'card', withheld: false},
    comparing: false,
    requested: 'api',
    custom: false,
    notice: undefined,
    ...(catalogFailure === undefined ? {} : {catalogFailure}),
    panes: [],
  })
  assert.deepEqual(snapshotReadiness(state(undefined)), {failure: 'The renderer "api" is not available in this build of Projections'})
  assert.deepEqual(snapshotReadiness(state('renderers/index.json returned 404')), {
    failure: "The renderers couldn't load: renderers/index.json returned 404",
  })
})

test("a hugging card's two panes ask for what both need in their arrangement", async () => {
  const {pairedHeight} = await import('../dist/ui/snapshot/hug.js')
  // A stage 800 px tall whose panes' frames got 700 px; the after pane asks for 1500.
  const panes = {current: 800, requested: [600, 1500], actual: [700, 700]}
  assert.equal(pairedHeight({...panes, stacked: false}), 1600, 'left and right: the taller pane decides')
  assert.equal(pairedHeight({...panes, stacked: true}), 2400, 'stacked: each equal row grows by it')
  assert.equal(pairedHeight({...panes, requested: [300, 400], stacked: false}), 500, 'content shorter than its frames hugs closer')
  assert.equal(pairedHeight({...panes, requested: [600, undefined], stacked: false}), undefined, 'until both panes ask')
})
