import {expect, test} from '@playwright/test'
import {openStage, type OffCentreLabel, type OffPixelChild} from '@githubnext/projections-renderer-testing/playwright'
import {harnessInspector} from '@githubnext/projections-renderer-harness/playwright'
import {scenarios} from './scenarios.js'

const scenarioKeys = scenarios.map(scenario => scenario.key)
/** runtime-policy/deployment with labels that wrap, in several fonts and sizes, added to it. */
const wrapped = 'runtime-policy/deployment (wrapped labels)'

/**
 * Labels centred on their capitals: the kit's `pk-label` trims a label's text box to its capitals and baseline and pads
 * it back to its line height. The renderer checks hold every scenario to it (`label-centring`); this case shows the
 * probe finds the labels a line box leaves off centre, by undoing the trim, as before the rule.
 */
test('the label-centring probe finds labels a line box leaves off centre, and none with pk-label', async ({page}, info) => {
  test.skip(info.project.name !== 'chromium-desktop', 'One engine shows the probe works; the checks run in every one.')
  const stage = await openStage(page, harnessInspector(), {scenario: 'runtime-policy/deployment', progress: 1, comparisonMode: 'diff'})
  await stage.measure('settle')
  expect(await stage.measure<OffCentreLabel[]>('labels')).toEqual([])
  await stage.frame.locator('head').evaluate(head => {
    const style = document.createElement('style')
    style.textContent = '.pk .pk-label.pk-label { text-box: none !important; padding-block: var(--pk-label-inset, 0px) !important }'
    head.append(style)
  })
  await stage.measure('settle')
  // Which labels a line box leaves off centre depends on the fonts' metrics; some always are.
  expect((await stage.measure<OffCentreLabel[]>('labels')).length).toBeGreaterThan(0)
})

/**
 * A label's box is its line height, so a pill, band or row it sizes is as tall as before it was trimmed: the text box
 * is trimmed to the font's capitals and padded back by its cap height (`1cap`). An engine trimming to other capitals
 * than `1cap` measures would leave every such box, and the frames around them, a fraction of a pixel off. A label that
 * wraps is a whole number of pixels tall too, where its line height is.
 *
 * One test per scenario, so each has a scenario's budget and the shards share them: one test walking every scenario
 * outgrew five minutes on CI's Linux WebKit.
 */
for (const key of [...scenarioKeys, wrapped]) {
  test(`${key}: a label's box is its line height, or whole pixels when it wraps`, async ({page}) => {
    const stage = await openStage(page, harnessInspector(), {
      scenario: key === wrapped ? 'runtime-policy/deployment' : key,
      progress: 1,
      comparisonMode: 'diff',
    })
    await stage.measure('settle')
    if (key === wrapped) {
      // Labels that wrap, in the theme's fonts and others, at the type scale's sizes and an inset, with and without an
      // identifier in their text (code in the monospace font, a pixel smaller, whose own metrics mustn't grow a line).
      await stage.frame.locator('.pk').evaluate(root => {
        const fixture = document.createElement('div')
        for (const family of ['inherit', 'var(--projections-font-family-mono)', 'Georgia, serif']) {
          for (const size of ['xs', 'sm', 'md', 'lg']) {
            for (const inset of [0, 2]) {
              for (const identifier of [false, true]) {
                const label = document.createElement('span')
                label.className = 'pk-label'
                label.style.cssText = `display:block;width:90px;line-height:1.5;font-family:${family};font-size:var(--projections-font-size-${size});--pk-label-inset:${inset}px`
                label.textContent = 'Eb cd ef gh ij kl mn op qr st uv'
                if (identifier) {
                  const code = document.createElement('code')
                  code.className = 'pk-code'
                  code.dataset.projectionsIdentifier = ''
                  code.textContent = 'app.kubernetes.io/part-of'
                  label.append(' ', code)
                }
                fixture.append(label)
              }
            }
          }
        }
        root.prepend(fixture)
      })
    }
    const found = await stage.frame.locator('.pk-label').evaluateAll(labels =>
      labels.flatMap(label => {
        const style = getComputedStyle(label)
        if (style.getPropertyValue('text-box-trim') !== 'trim-both' || style.display === 'inline') return []
        const lineHeight = Number.parseFloat(style.lineHeight)
        // Its line height and inset, resolved: the least it may be (the floor of a `calc-size()` that rounds it up).
        const expected = Number.parseFloat(/([\d.]+)px\)\)$/u.exec(style.minHeight)?.[1] ?? style.minHeight)
        // Measured as laid out: a renderer that fits its drawing with a transform (database, github-actions) draws its
        // labels scaled, as the label-centring probe allows.
        let scale = 1
        for (let node = label.parentElement; node; node = node.parentElement) {
          const transform = getComputedStyle(node).transform
          if (transform !== 'none') {
            const matrix = new DOMMatrixReadOnly(transform)
            scale *= Math.hypot(matrix.a, matrix.b)
          }
        }
        const height = label.getBoundingClientRect().height / scale
        if (!lineHeight || !expected) return []
        const name = `${label.getAttribute('class') ?? ''} (${style.fontFamily.split(',')[0]} ${style.fontSize})`
        // One line: less than a line taller than that, and exactly it.
        if (height <= expected + 0.5 * lineHeight) {
          return Math.abs(height - expected) > 0.05 ? [`${name}: ${height.toFixed(3)}px, not ${expected}px`] : []
        }
        // Wrapped, with a whole line height: a whole number of pixels.
        if (lineHeight % 1 !== 0) return []
        return Math.abs(height - Math.round(height)) > 0.001 ? [`${name}: wrapped to ${height.toFixed(4)}px, not whole pixels`] : []
      }),
    )
    expect([...new Set(found)]).toEqual([])
  })
}

// A renderer that fits its drawing with a transform (database scales its content) draws its labels scaled: they are
// measured in their own laid-out pixels, so a centred label stays centred at any scale.
test('the label-centring probe measures labels drawn scaled as laid out', async ({page}, info) => {
  test.skip(info.project.name !== 'chromium-desktop', 'One engine shows the probe works; the checks run in every one.')
  const stage = await openStage(page, harnessInspector(), {scenario: 'runtime-policy/deployment', progress: 1, comparisonMode: 'diff'})
  await stage.measure('settle')
  expect(await stage.measure<OffCentreLabel[]>('labels')).toEqual([])
  await stage.frame.locator('.pk').evaluate(root => {
    for (const child of root.children) if (child instanceof HTMLElement) child.style.transform = 'scale(0.6)'
  })
  expect(await stage.measure<OffCentreLabel[]>('labels')).toEqual([])
})

// Words with a code span in them are prose, not an identifier: the label keeps the UI font (only a ValueChange marked
// `code` sets its values in the monospace font).
test('a label of mixed prose keeps the UI font around its code', async ({page}, info) => {
  test.skip(info.project.name !== 'chromium-desktop', 'Computed fonts, the same in every engine.')
  const stage = await openStage(page, harnessInspector(), {scenario: 'runtime-policy/deployment', progress: 1, comparisonMode: 'diff'})
  await stage.measure('settle')
  const fonts = await stage.frame.locator('.pk').evaluate(root => {
    const probe = document.createElement('span')
    probe.className = 'pk-label'
    probe.innerHTML = 'Using <code class="pk-code" data-projections-identifier="">cache</code> now'
    root.prepend(probe)
    const code = probe.querySelector('code') ?? probe
    return {label: getComputedStyle(probe).fontFamily, code: getComputedStyle(code).fontFamily, ui: getComputedStyle(root).fontFamily}
  })
  expect(fonts.label).toBe(fonts.ui)
  expect(fonts.code).not.toBe(fonts.ui)
  // And in the scenario's own warning notes, which are such prose.
  const notes = await stage.frame
    .locator('.rp-warning > .pk-label')
    .evaluateAll(labels => labels.map(label => getComputedStyle(label).fontFamily))
  expect(notes.length).toBeGreaterThan(0)
  expect(new Set(notes)).toEqual(new Set([fonts.ui]))
})

/**
 * Centred on whole pixels: a label's line box is rounded up to a whole pixel and icons are even squares, so
 * a band's icon centres at whole gaps. Undone (a 13px icon, a 19.5px line), the probe finds it off them.
 */
test('the centred-pixels probe finds an icon a half pixel off in its band, and none with even room', async ({page}, info) => {
  test.skip(info.project.name !== 'chromium-desktop', 'One engine shows the probe works; the checks run in every one.')
  const stage = await openStage(page, harnessInspector(), {scenario: 'runtime-policy/deployment', progress: 1, comparisonMode: 'diff'})
  await stage.measure('settle')
  expect(await stage.measure<OffPixelChild[]>('pixels')).toEqual([])
  await stage.frame.locator('head').evaluate(head => {
    const style = document.createElement('style')
    style.textContent =
      '.pk [data-icon] { width: 1em !important; height: 1em !important } .pk .pk-label.pk-label { min-height: calc(1lh + 2 * var(--pk-label-inset, 0px)) !important; padding-block: calc((1lh - 1cap) / 2 - 0.5px + var(--pk-label-inset, 0px)) !important }'
    head.append(style)
  })
  await stage.measure('settle')
  const found = (await stage.measure<OffPixelChild[]>('pixels')).map(child => `${child.element} in ${child.holder}`)
  expect(found).toEqual(expect.arrayContaining([expect.stringMatching(/^span\.pk-icon in header\.pk-group-header/u)]))
})

/**
 * What the centred-pixels probe holds and how it measures: an image is a box though it's inline; a box inside an
 * invisible container isn't seen; a box at the start of a grid row a pixel shorter than its neighbour is laid out, not
 * centred; a collapsed table cell's room is inside half of each rule it shares, the one under it drawn by the cell below
 * it, not the next row's widest.
 */
test('the centred-pixels probe sees inline images, skips invisible and laid-out boxes and measures collapsed cells inside half their rules', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'chromium-desktop', 'One engine shows the probe works; the checks run in every one.')
  const stage = await openStage(page, harnessInspector(), {scenario: 'runtime-policy/deployment', progress: 1, comparisonMode: 'diff'})
  await stage.measure('settle')
  await stage.frame.locator('body').evaluate(body => {
    const fixture = document.createElement('div')
    const square = (size: number, name: string) =>
      `<span class="${name}" style="display:block;margin:auto;width:${size}px;height:${size}px;background:#333"></span>`
    const cell = (style: string, content = '') => `<td style="border:1px solid #888;padding:0;${style}">${content}</td>`
    fixture.innerHTML = `
      <div style="opacity:0"><div style="display:flex;align-items:center;width:32px;height:32px;background:#eee">${square(13, 'px-hidden')}</div></div>
      <div style="width:32px;height:32px;background:#eee;text-align:center;line-height:0"><img class="px-image" width="13" height="13" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="></div>
      <div style="display:grid;grid-template-columns:10px 10px;align-items:start;padding:4px 0;width:20px;background:#eee"><span class="px-laid" style="display:block;height:13px;background:#333"></span><span style="display:block;height:14px"></span></div>
      <table style="border-collapse:collapse;border-spacing:0">
        <tr>${cell('width:32px;height:33px', square(14, 'px-cell'))}${cell('width:32px;height:33px')}</tr>
        <tr>${cell('height:8px')}${cell('height:8px;border-top-width:3px')}</tr>
      </table>`
    fixture.style.cssText = 'position:absolute;top:0;left:0;z-index:10;background:#fff'
    body.append(fixture)
  })
  const found = (await stage.measure<OffPixelChild[]>('pixels')).map(child => `${child.element} ${child.axis}`)
  expect(found).toEqual(['img.px-image horizontal'])
})

/**
 * Text cut or out of its box (`diff-clipping`): a box trimmed to its capitals and baseline that hides its overflow cuts
 * its descenders, and a gutter sized in `ch` on a `pk-label` (border-box) leaves no room for its padding. A `pk-label`
 * pads its trimmed box back, so it may truncate; a trimmed box clipped only across keeps its descenders; a gutter that
 * holds its padding holds its digits. Only glyphs that show count: the characters an ellipsis hides, and text a nearer
 * scroll container scrolls out of view, don't. A box with an ellipsis but no line height (an identifier's cut segment
 * in a label) hides its text whole, which is said as such; one holding only smaller text, as tall as its lines, doesn't.
 */
test('the clipping probe finds descenders a trimmed box cuts and digits past their gutter, and none where they fit', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'chromium-desktop', 'One engine shows the probe works; the checks run in every one.')
  const stage = await openStage(page, harnessInspector(), {scenario: 'runtime-policy/deployment', progress: 1, comparisonMode: 'diff'})
  await stage.measure('settle')
  expect(await stage.measure<string[]>('clipping')).toEqual([])
  await stage.frame.locator('.pk').evaluate(root => {
    const fixture = document.createElement('div')
    const trimmed = 'display:block;width:90px;text-box:trim-both cap alphabetic;white-space:nowrap;text-overflow:ellipsis'
    const gutter = 'display:block;padding:0 var(--projections-space-2);white-space:nowrap'
    fixture.innerHTML = `
      <span class="cut-hidden" style="${trimmed};overflow:hidden">jobs hidden by scope gjpy</span>
      <span class="cut-across" style="${trimmed};overflow-x:clip">jobs hidden by scope gjpy</span>
      <span class="pk-label pk-truncate" style="width:90px">jobs hidden by scope gjpy</span>
      <span class="pk-label gutter-narrow" style="${gutter};width:2ch">10</span>
      <span class="pk-label gutter-wide" style="${gutter};width:calc(2ch + 2 * var(--projections-space-2))">10</span>
      <span class="cut-hidden-caps" style="${trimmed};overflow:hidden;width:40px">EEEEEEEEEE gjpy</span>
      <span class="pk-label">-- <span class="flat" style="display:inline-block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;line-height:0;vertical-align:top">subscription</span></span>
      <div class="small-text" style="display:flex;height:12px;font-size:32px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><span style="font-size:8px;line-height:12px">small text, whole</span></div>
      <div class="outer-hidden" style="overflow:hidden;height:40px;font-size:16px">
        <div class="scrolled" style="overflow:auto;height:20px"><div style="height:32px"></div><div>gjpy below the scrollport</div></div>
      </div>`
    root.prepend(fixture)
  })
  const found = await stage.measure<string[]>('clipping')
  expect(found).toEqual([
    expect.stringMatching(/^span\.cut-hidden cuts [\d.]+px off the bottom of the glyphs of "jobs hidden by scope gjpy"/u),
    expect.stringMatching(/^span\.pk-label\.gutter-narrow's text "10" runs [\d.]+px past its right edge/u),
    expect.stringMatching(/^span\.flat hides its text "subscription": it shows [\d.]+×0px for text \d+px tall/u),
  ])
})

/**
 * Text under a box pinned in its scroll box (`diff-clipping` at full width): a table's Change column, pinned to the
 * frame's right edge, over the end of a cell the table had no room for, which a still image can't scroll to. Only text
 * that is drawn there counts: not the tail an ellipsis hides, not visually hidden text, and not text drawn above the
 * pinned box.
 */
test('the covered probe finds text under a pinned box, and none hidden by an ellipsis, visually hidden or drawn above it', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'chromium-desktop', 'One engine shows the probe works; the checks run in every one.')
  const stage = await openStage(page, harnessInspector(), {scenario: 'runtime-policy/deployment', progress: 1, comparisonMode: 'diff'})
  await stage.measure('settle')
  expect(await stage.measure<string[]>('covered')).toEqual([])
  await stage.frame.locator('.pk').evaluate(root => {
    const fixture = document.createElement('div')
    // Each a scroll box 240px wide with a row wider than it: what it holds, then a column pinned at the box's right edge.
    const row = (holds: string) => `
      <div style="overflow-x:auto;width:240px;font-size:14px;line-height:20px">
        <div style="position:relative;display:flex;width:400px">
          <span style="flex:none;width:320px;white-space:nowrap">${holds}</span>
          <span class="pinned" style="position:sticky;right:0;z-index:1;width:80px;background:#fff">Change</span>
        </div>
      </div>`
    fixture.innerHTML = [
      row('greater_than_or_equal_to: 0, less_than_or_equal_to: 50'),
      // A box that clips its line short of the column: the rest is hidden, not covered.
      row('<span style="display:block;overflow:hidden;width:150px">a clip box hides the end of this line</span>'),
      // Visually hidden text under the column is never drawn.
      row('<span style="position:absolute;top:0;left:200px;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)">hidden words</span>'),
      // Text on a layer above the column is drawn over it.
      row('<span style="position:relative;z-index:2">drawn above the pinned column on a layer of its own</span>'),
    ].join('')
    root.prepend(fixture)
  })
  expect(await stage.measure<string[]>('covered')).toEqual([
    expect.stringMatching(/^span\.pinned is pinned over the text "greater_than_or_equal_to: 0, less_than/u),
  ])
})

test("the clipping probe finds an item's text drawn over another item, and none over empty room", async ({page}, info) => {
  test.skip(info.project.name !== 'chromium-desktop', 'One engine shows the probe works; the checks run in every one.')
  const stage = await openStage(page, harnessInspector(), {scenario: 'runtime-policy/deployment', progress: 1, comparisonMode: 'diff'})
  await stage.measure('settle')
  await stage.frame.locator('.pk').evaluate(root => {
    const fixture = document.createElement('div')
    const row = 'display:block;position:relative;height:20px;width:200px;line-height:20px'
    const words = 'a signature that wraps onto several lines of its own'
    // Text drawn up from a row's bottom covers the row above; under a scrollport it shows only inside it.
    fixture.innerHTML = `
      <div style="${row}" data-entity-id="fixture-above">row above</div>
      <div style="${row}" data-entity-id="fixture-grows"><div style="position:absolute;bottom:0">${words}</div></div>
      <div style="${row};visibility:hidden" data-entity-id="fixture-hidden">hidden row</div>
      <div style="${row}" data-entity-id="fixture-over-hidden"><div style="position:absolute;bottom:0">${words}</div></div>
      <div style="${row}" data-entity-id="fixture-scrolled"><div style="height:20px;overflow:auto">${words}</div></div>
      <div style="${row}" data-entity-id="fixture-below-scrolled">row below</div>
      <div style="${row}" data-entity-id="fixture-away"><div style="position:absolute;top:60px;white-space:nowrap">far below</div></div>
      <div style="${row};margin:5px 0 60px" data-entity-id="fixture-between">between</div>
      <div style="${row};height:4px;margin-top:30px" data-entity-id="fixture-thin"><div style="position:absolute;top:-10px">thin row</div></div>
      <div style="${row};height:15px" data-entity-id="fixture-under">row under</div>
      <div style="${row};height:9px;margin-top:20px" data-entity-id="fixture-caps-above"></div>
      <div style="${row};height:9px;font-size:12px;line-height:9px" data-entity-id="fixture-caps">CAPS ONLY</div>
      <div style="${row};height:9px" data-entity-id="fixture-caps-next"></div>
      <div style="${row};height:22px;margin-top:20px;font-size:12px;line-height:12px;white-space:pre" data-entity-id="fixture-mixed">gjpy
CAPS</div>
      <div style="${row};height:9px" data-entity-id="fixture-mixed-next"></div>
      <div class="fixture-wrapper" style="width:200px;margin-top:20px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-indent:-20px"><span style="display:inline-block;max-width:100%;overflow:hidden;text-overflow:ellipsis;text-indent:0;vertical-align:top">broadcastReconnectNotification</span></div>
      <div class="fixture-start-cut" style="width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;direction:rtl;text-align:left"><span style="direction:ltr;unicode-bidi:isolate">pkg.broadcastReconnectNotification.WithItsTail</span></div>`
    root.prepend(fixture)
  })
  const found = (await stage.measure<string[]>('clipping')).filter(line => line.includes('fixture-'))
  // Text past both sides of a thin row is drawn over the row under it; a box that keeps a text's start sits in one that
  // hides it. Capitals in a row trimmed to them, whose line box reaches past it, draw no ink over the next, nor does a last line
  // of capitals under a line with descenders. A right-to-left box cuts at its left, its end: text it
  // cuts there isn't pulled before its start.
  expect(found).toEqual([
    expect.stringMatching(/^div\[data-entity-id="fixture-grows"\]'s text "a signature that wraps[^"]*" is drawn [\d.]+px past its top/u),
    expect.stringMatching(/^div\[data-entity-id="fixture-thin"\]'s text "thin row" is drawn [\d.]+px past its bottom/u),
    expect.stringMatching(/^div\.fixture-wrapper hides the start of its text "broadcastReconnectNotification"/u),
  ])
})
