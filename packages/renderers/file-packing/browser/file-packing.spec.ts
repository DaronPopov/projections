import {expect, test, type FrameLocator} from '@playwright/test'
import {languageColor, languageNamed} from '@githubnext/projections-renderer-sdk/languages'
import {defaultThemeTokens} from '@githubnext/projections-renderer-sdk/protocol'
import {mutedPaint} from '../src/accent.js'
import {openStage} from '@githubnext/projections-renderer-testing/playwright'
import {harnessInspector, openRenderer, samples} from '@githubnext/projections-renderer-harness/playwright'
import {weightedFiles} from '../../kit/browser/fixtures.js'
import {measureFrame, type FrameMeasurement} from '../../kit/browser/invariants/frame.js'
import {scrubFailures} from '../../kit/browser/invariants/scrub.js'
import {scrubSuite, selectionSuite} from '../../kit/browser/suite.js'

scrubSuite([weightedFiles()])
selectionSuite(weightedFiles(), 'b')

const radius = (frame: FrameLocator, id: string) =>
  frame.locator(`.fp-node[data-entity-id="${id}"] .fp-surface`).evaluate(circle => Number(circle.getAttribute('r')))

test('circle areas follow weights at both endpoints', async ({page}) => {
  const {before, after} = weightedFiles()
  const renderer = await openRenderer(page, {renderer: 'file-packing', before, after, progress: 0})
  expect(((await radius(renderer.frame, 'c')) / (await radius(renderer.frame, 'b'))) ** 2).toBeCloseTo(1.5, 5)
  await renderer.seek(1)
  expect(((await radius(renderer.frame, 'b')) / (await radius(renderer.frame, 'c'))) ** 2).toBeCloseTo(35 / 15, 5)
})

test('names are drawn in the code font, folders included', async ({page}) => {
  const renderer = await openStage(page, harnessInspector(), {scenario: 'file-packing/sample-app', progress: 1})
  const {count, proportional} = await renderer.measure<{count: number; proportional: string[]}>('identifiers')
  expect(count).toBeGreaterThan(3)
  expect(proportional).toEqual([])
  const fonts = await renderer.frame.locator('.pk').evaluate(root => ({
    name: getComputedStyle(root.querySelector('.fp-label')!).fontFamily,
    folder: getComputedStyle(root.querySelector('.fp-folder-label')!).fontFamily,
  }))
  expect(fonts.folder).toBe(fonts.name)
})

test('files are colored by type, consistently from before to after, with the legend drawn by the host', async ({page}) => {
  const renderer = await openStage(page, harnessInspector(), {scenario: 'file-packing/sample-app', progress: 0})
  const fill = (id: string) =>
    renderer.frame.locator(`[data-entity-id="${id}"] .fp-surface`).evaluate(circle => getComputedStyle(circle).fill)
  const before = {ts: await fill('file:src/api/client.ts'), css: await fill('file:src/styles/app.css')}
  expect(before.ts).not.toBe(before.css)
  await renderer.seek(1)
  expect(await fill('file:src/api/types.ts')).toBe(before.ts)
  expect(await fill('file:src/search/rank.ts')).toBe(before.ts)
  const {legend} = await renderer.state()
  expect(legend?.title).toBe('Languages and file types, sized by bytes')
  const typescript = languageColor(languageNamed('TypeScript')!, 'light')!
  expect(legend?.items.find(item => item.label === 'TypeScript')).toEqual({label: 'TypeScript', color: typescript, shape: 'circle'})
  // The circle is that color muted into the folder surface (`mutedPaint`); the legend keeps the full color.
  const muted = mutedPaint(typescript, defaultThemeTokens('light'))?.fill ?? ''
  const [r, g, b] = [1, 3, 5].map(index => Number.parseInt(muted.slice(index, index + 2), 16))
  expect(before.ts).toBe(`rgb(${r}, ${g}, ${b})`)
})

test('hovering a circle shows its path, size and how its size changed', async ({page}) => {
  const renderer = await openStage(page, harnessInspector(), {scenario: 'file-packing/sample-app', progress: 1})
  await renderer.frame.locator('[data-entity-id="file:src/api/client.ts"]').hover()
  const tooltip = renderer.frame.locator('.fp-tooltip')
  await expect(tooltip).toContainText('src/api/client.ts')
  await expect(tooltip).toContainText('4.8 KB')
  await expect(tooltip).toContainText('+2.5 KB (was 2.4 KB)')
  // Another pane's hover shows the same details once the pointer leaves.
  await page.mouse.move(0, 0)
  await renderer.hover('file:src/search/rank.ts')
  await expect(tooltip).toContainText('Added')
})

test('the root holding everything is not selectable: empty space clears, and focus starts at the top level', async ({page}) => {
  const renderer = await openStage(page, harnessInspector(), {scenario: 'file-packing/sample-app', progress: 1})
  await renderer.measure('settle')
  // The root is the stage itself, not an item: nothing stands for it, so nothing draws a ring around the whole stage.
  await expect(renderer.frame.locator('[data-entity-id="directory:."]')).toHaveCount(0)
  await renderer.frame.locator('[data-entity-id="file:README.md"]').click()
  await expect.poll(async () => (await renderer.state()).selection).toBe('file:README.md')
  const stage = await renderer.frame.locator('.fp-packing').boundingBox()
  if (!stage) throw new Error('The packing has no box.')
  // A point of the stage that no circle covers.
  const empty = await renderer.frame.locator('.fp-packing').evaluate(svg => {
    const box = svg.getBoundingClientRect()
    for (let y = box.top + 2; y < box.bottom; y += 8) {
      for (let x = box.left + 2; x < box.right; x += 8) {
        const hit = document.elementFromPoint(x, y)
        if (hit && svg.contains(hit) && !hit.closest('[data-entity-id]')) return {x: x - box.left, y: y - box.top}
      }
    }
    return undefined
  })
  if (!empty) throw new Error('The stage has no empty space.')
  await page.mouse.click(stage.x + empty.x, stage.y + empty.y)
  await expect.poll(async () => (await renderer.state()).selection).toBeNull()
  // The first item keyboard focus reaches is a circle on the stage, not something around it.
  await renderer.frame.locator('body').evaluate(body => body.focus())
  await page.keyboard.press('Tab')
  const first = renderer.frame.locator(':focus')
  await expect(first).toHaveClass(/\bfp-node\b/u)
  await expect(first).toHaveAttribute('data-ground', 'stage')
  await expect(first).toHaveAttribute('data-entity-id', /^(?!directory:\.$)/u)
})

test('depth and folder controls collapse and hide folders', async ({page}) => {
  const renderer = await openStage(page, harnessInspector(), {scenario: 'file-packing/sample-app', progress: 1})
  const {controls} = await renderer.state()
  expect(controls.map(control => control.id)).toEqual([
    'maxDepth',
    'measure',
    'hideDependencies',
    'hideLockfiles',
    'show.docs',
    'show.public',
    'show.src',
    'show.test',
  ])
  await renderer.setOptions({maxDepth: 1})
  await expect(renderer.frame.locator('[data-entity-id="file:src/main.ts"]')).toHaveCount(0)
  await expect(renderer.frame.locator('.fp-file[data-entity-id="directory:src"]')).toHaveCount(1)
  await renderer.setOptions({'show.src': false, hideLockfiles: true})
  await expect(renderer.frame.locator('[data-entity-id="directory:src"]')).toHaveCount(0)
  await expect(renderer.frame.locator('[data-entity-id="file:package-lock.json"]')).toHaveCount(0)
  await expect(renderer.frame.locator('[data-entity-id="file:README.md"]')).toHaveCount(1)
})

test('the diff keeps removed files where they were and marks every change', async ({page}) => {
  // Wide enough for the status lines this names: a phone's smaller circles state them as glyphs.
  await page.setViewportSize({width: 1280, height: 800})
  const renderer = await openStage(page, harnessInspector(), {scenario: 'file-packing/sample-app', comparisonMode: 'diff'})
  const removed = renderer.frame.locator('[data-entity-id="file:src/vendor/moment.js"]')
  await expect(removed).toHaveAttribute('aria-label', /Removed/u)
  await expect(removed.locator('.fp-emphasis.removed')).toHaveCount(1)
  await expect(renderer.frame.locator('[data-entity-id="file:src/search/rank.ts"] .fp-emphasis.added')).toHaveCount(1)
  await expect(renderer.frame.locator('.fp-labels .pk-status-part.modified').first()).toBeVisible()
  // A modified file's status line names how its size changed, in place of `Modified`: old → new where that fits, else
  // the difference alone.
  const status = (id: string) => renderer.frame.locator(`.fp-labels [data-label-for="${id}"] .fp-status`)
  await expect(status('file:src/api/client.ts')).toHaveText(/2\.4 KB → 4\.8 KB/u)
  await expect(status('file:README.md')).toHaveText(/\+340 B/u)
  await expect(renderer.frame.locator('.fp-labels .fp-status', {hasText: 'Modified'})).toHaveCount(0)
})

// The skill's frame review, as a regression: 2% steps through this repository's own tree there and back, every
// painted frame free of partly overlapping circles, with endpoints undecorated.
test('this repository’s tree scrubs without collisions in either direction', async ({page}) => {
  test.setTimeout(240_000)
  const renderer = await openStage(page, harnessInspector(), {scenario: 'file-packing/opensource-tree', progress: 0})
  const frames: FrameMeasurement[] = []
  await renderer.scrub(samples(50, {roundTrip: true}), async () => {
    frames.push(await renderer.frame.locator('.pk').evaluate(measureFrame))
  })
  expect(scrubFailures(frames)).toEqual([])
  const ends = frames.filter(frame => frame.progress === 0 || frame.progress === 1)
  expect(ends.every(frame => frame.decorated.length === 0)).toBe(true)
  expect(frames.some(frame => frame.decorated.length > 0)).toBe(true)
})

// Hover must stay as cheap as in other renderers: another pane's hover and the pointer only mark the entity and show
// the tooltip, without recomputing the frame or the labels or redrawing the circles (see the performance marks).
test('hover never recomputes the layout, the labels or the circles', async ({page}) => {
  const renderer = await openStage(page, harnessInspector(), {scenario: 'file-packing/opensource-tree', progress: 1})
  const marks = () =>
    renderer.frame
      .locator('body')
      .evaluate(() =>
        Object.fromEntries(['layout', 'labels', 'draw'].map(name => [name, performance.getEntriesByName(`file-packing:${name}`).length])),
      )
  await renderer.measure('settle')
  const settled = await marks()
  expect(settled.layout).toBeGreaterThan(0)
  const id = 'file:README.md'
  await renderer.hover(id)
  await expect(renderer.frame.locator(`[data-entity-id="${id}"][data-projections-hovered]`)).toHaveCount(1)
  await expect(renderer.frame.locator('.fp-tooltip')).toContainText('README.md')
  await renderer.hover(null)
  await renderer.frame.locator(`[data-entity-id="${id}"]`).hover()
  await expect(renderer.frame.locator('.fp-tooltip')).toContainText('README.md')
  await page.mouse.move(1, 1)
  await expect(renderer.frame.locator('.fp-tooltip')).toHaveCount(0)
  expect(await marks()).toEqual(settled)
})

test("a settings map takes the definition's kind colors and nouns, draws flags and names every group", async ({page}) => {
  const renderer = await openStage(page, harnessInspector(), {scenario: 'file-packing/settings-map', progress: 1})
  const {legend, summary} = await renderer.state()
  expect(legend?.title).toBe('Kinds, with flags as dots, sized by weight')
  expect(legend?.items.find(item => item.label === 'secret')).toEqual({label: 'secret', token: 'chart-11', shape: 'circle'})
  expect(legend?.items.find(item => item.label === 'pre-release')).toEqual({label: 'pre-release', token: 'chart-15', shape: 'circle'})
  const nouns = Object.fromEntries((summary ?? []).flatMap(item => ('kind' in item ? [[item.kind, item.noun.plural]] : [])))
  expect(nouns).toMatchObject({secret: 'secret keys', hidden: 'hidden', 'not-patchable': 'not patchable', 'pre-release': 'pre-releases'})
  // A secret, hidden key carries a hidden dot in the hidden kind's color, and says so.
  const key = renderer.frame.locator('[data-entity-id="setting:providers.atlas.credentialsFile"]')
  await expect(key).toHaveAttribute('aria-label', /flagged hidden/u)
  const fill = (selector: string) =>
    renderer.frame
      .locator(selector)
      .first()
      .evaluate(circle => getComputedStyle(circle).fill)
  // The dot takes the hidden kind's full color, as its legend swatch does (circles are filled with it muted).
  const hidden = legend?.items.find(item => item.label === 'hidden')
  const token = hidden && 'token' in hidden ? hidden.token : undefined
  expect(token).toBeDefined()
  const tokenFill = await renderer.frame.locator('svg.fp-packing').evaluate((svg, name) => {
    const probe = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
    probe.style.fill = `var(--projections-${name})`
    svg.append(probe)
    const color = getComputedStyle(probe).fill
    probe.remove()
    return color
  }, token)
  expect(await fill('[data-entity-id="setting:providers.atlas.credentialsFile"] .fp-flag[data-flag="hidden"]')).toBe(tokenFill)
  // Crowded or long, every group keeps a name: abbreviated, or along the bottom of its outline.
  for (const width of [1000, 640]) {
    await renderer.setWidth(width)
    await renderer.measure('settle')
    const unnamed = await renderer.frame.locator('.fp-folder').evaluateAll(folders =>
      folders
        .filter(folder => Number(folder.querySelector('.fp-surface')?.getAttribute('r')) >= 24)
        .map(folder => folder.getAttribute('data-entity-id'))
        .filter(id => !document.querySelector(`.fp-labels [data-label-for="${CSS.escape(id ?? '')}"] .fp-folder-label`)),
    )
    expect(unnamed, `at ${width} px`).toEqual([])
  }
})
