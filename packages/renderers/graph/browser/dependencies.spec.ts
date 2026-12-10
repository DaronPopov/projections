import {readFileSync} from 'node:fs'
import {expect, test, type FrameLocator} from '@playwright/test'
import {harnessInspector, openRenderer} from '@githubnext/projections-renderer-harness/playwright'
import {openStage} from '@githubnext/projections-renderer-testing/playwright'
import type {Extraction} from '@githubnext/projections-schemas'
import {paneStatusSuite} from '../../kit/browser/status.js'

const fixture = (name: string): Extraction =>
  JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), 'utf8')) as Extraction
const before = fixture('npm-workspace-v1')
const after = fixture('npm-workspace-v2')

paneStatusSuite({name: 'npm workspace', renderer: 'dependencies', before, after})

test('dependency graphs lay out left to right, roots first, with transitive packages summarized', async ({page}) => {
  const renderer = await openRenderer(page, {renderer: 'dependencies', extraction: after})
  const frame = renderer.frame
  await expect(frame.locator('svg.graph')).toHaveAttribute('data-orientation', 'horizontal')
  // Workspace members and their direct dependencies are cards; nothing deeper is, until expanded.
  await expect(frame.locator('[data-entity-id="workspace:@shop/api"]')).toBeVisible()
  await expect(frame.locator('[data-entity-id="package:express"]')).toBeVisible()
  await expect(frame.locator('[data-entity-id="package:body-parser"]')).toHaveCount(0)
  // A relationship is named by its ends and kind, then its own label (a version range), never by the range alone.
  await expect(
    frame.getByRole('button', {name: 'Inspect relationship @shop/api → express (dependencies), 5.1.0', exact: true}),
  ).toHaveCount(1)
  const summary = frame.locator('[data-graph-synthetic="transitive:package:express"]')
  await expect(summary).toContainText(/\d+ more packages/u)
  await expect(summary).toHaveAttribute('aria-label', /^Show \d+ transitive packages of express$/u)
  // Summaries stand for no entity, so hosts never see their IDs.
  await expect(frame.locator('[data-entity-id^="transitive"]')).toHaveCount(0)
  expect((await renderer.state()).steps).toEqual([])
  await expect(frame.locator('.node-emphasis, .pk-svg-status')).toHaveCount(0)
  // The summary is prose; package names and versions are identifiers.
  expect(await summary.locator('.node-label').evaluate(element => getComputedStyle(element).fontFamily)).not.toMatch(/mono/iu)
  expect(
    await frame
      .locator('[data-entity-id="package:express"] .node-detail')
      .evaluate(element => element.textContent + getComputedStyle(element).fontFamily),
  ).toMatch(/^5\.1\.0.*mono/iu)
  // Selecting a summary expands it in place and reports no selection to the host.
  await summary.click()
  await expect(frame.locator('[data-entity-id="package:body-parser"]')).toBeVisible()
  expect((await renderer.state()).selection ?? null).toBeNull()
})

test('an expanded package collapses again from the card in its summary’s place, by pointer or keyboard', async ({page}) => {
  const renderer = await openRenderer(page, {renderer: 'dependencies', extraction: after})
  const frame = renderer.frame
  const card = frame.locator('[data-graph-synthetic="transitive:package:express"]')
  const count = Number(/\d+/u.exec((await card.locator('.node-label').textContent())!)![0])
  await expect(card).toHaveAttribute('aria-label', `Show ${count} transitive packages of express`)
  await expect(card).toHaveAttribute('aria-expanded', 'false')
  await card.focus()
  await page.keyboard.press('Enter')
  // The same card, still focused, now closes the group it opened.
  await expect(frame.locator('[data-entity-id="package:body-parser"]')).toBeVisible()
  await expect(card).toContainText(`Collapse ${count} packages`)
  await expect(card).toHaveAttribute('aria-label', `Collapse ${count} transitive packages of express`)
  await expect(card).toHaveAttribute('aria-expanded', 'true')
  await expect(card).toBeFocused()
  expect(await card.locator('.node-label').evaluate(element => getComputedStyle(element).fontFamily)).not.toMatch(/mono/iu)
  // A package the collapse hides is no longer selected. The host's selection reaches the renderer in a message of its
  // own: the collapse that follows must see it drawn, or it collapses with nothing selected and the selection then
  // arrives naming the hidden package.
  await renderer.select('package:body-parser')
  await expect(frame.locator('[data-entity-id="package:body-parser"]')).toHaveAttribute('aria-pressed', 'true')
  await card.focus()
  await page.keyboard.press(' ')
  await expect(frame.locator('[data-entity-id="package:body-parser"]')).toHaveCount(0)
  await expect(card).toContainText(`${count} more packages`)
  await expect(card).toBeFocused()
  await expect.poll(async () => (await renderer.state()).selection ?? null).toBeNull()
  // And it opens again.
  await card.click()
  await expect(frame.locator('[data-entity-id="package:body-parser"]')).toBeVisible()
  // Every package shown leaves nothing to collapse.
  await renderer.setOptions({transitive: true})
  await expect(frame.locator('[data-graph-synthetic]')).toHaveCount(0)
})

test('the "All packages" control shows every transitive package', async ({page}) => {
  const renderer = await openRenderer(page, {renderer: 'dependencies', extraction: after})
  const state = await renderer.state()
  expect(state.controls.map(control => control.id)).toEqual(['zoom-out', 'zoom-fit', 'zoom-in', 'transitive', 'paths'])
  await renderer.setOptions({transitive: true})
  await expect(renderer.frame.locator('svg.graph .graph-node[data-entity-id]')).toHaveCount(after.entities.length)
  await expect(renderer.frame.locator('[data-graph-synthetic]')).toHaveCount(0)
})

test('direct changes are cards, the packages they bring are on their cards, and version bumps read as upgrades', async ({page}) => {
  const renderer = await openRenderer(page, {renderer: 'dependencies', before, after, progress: 0})
  const frame = renderer.frame
  for (const id of ['package:express', 'package:lodash', 'package:react']) {
    await expect(frame.locator(`[data-entity-id="${id}"]`)).toHaveCount(1)
  }
  // body-parser is transitive and moves with Express 5: express's card presents it.
  await expect(frame.locator('[data-entity-id="package:body-parser"]')).toHaveCount(0)
  await expect(frame.locator('[data-entity-id="package:express"]')).toHaveAttribute('data-entity-aliases', /package:body-parser/u)
  await renderer.seek(1)
  await expect(frame.locator('[data-entity-id="package:zod"]')).toHaveCount(1)
  await expect(frame.locator('[data-entity-id="package:lodash"]')).toHaveCount(0)
  // Endpoints are neutral: no emphasis or status at either end.
  for (const progress of [0, 1]) {
    await renderer.seek(progress)
    await expect(frame.locator('.node-emphasis, .pk-svg-status')).toHaveCount(0)
  }
  const {steps} = await renderer.state()
  let upgraded = false
  for (const end of steps) {
    await renderer.seek(end, {highlighting: 1})
    const status = frame.locator('[data-entity-id="package:express"] .pk-svg-status')
    const text = (await status.allTextContents()).join(' ')
    if (text.includes('Upgraded') && (await status.locator('[data-icon="upgraded"]').count())) upgraded = true
  }
  expect(upgraded, 'express states its upgrade as icon and word').toBe(true)
  await expect(frame.locator('[data-entity-id="package:express"]')).toHaveAttribute('aria-label', /Modified, Upgraded/u)
})

test("the Changes scope draws an added dependency with the path to its workspace, not the target's other dependents", async ({page}) => {
  // A monorepo whose renderer starts using linkedom, which an integration forty fixtures use already uses.
  const workspace = (id: string) => ({id, kind: 'workspace-package', label: id, data: {workspaceMember: true}})
  const uses = (from: string, to: string) => ({id: `${from}>${to}`, kind: 'dependencies', label: '^1.0.0', from, to})
  const fixtures = Array.from({length: 40}, (_, index) => `workspace:fixture-${index}`)
  const entities = [
    ...['workspace:root', 'workspace:renderer', 'workspace:mdx', ...fixtures].map(workspace),
    {id: 'package:linkedom', kind: 'external-package', label: 'linkedom'},
  ]
  const relationships = [
    uses('workspace:root', 'workspace:renderer'),
    uses('workspace:root', 'workspace:mdx'),
    uses('workspace:mdx', 'package:linkedom'),
    ...fixtures.map(id => uses(id, 'workspace:mdx')),
  ]
  const graph = (edges: typeof relationships): Extraction => ({protocolVersion: 0, schema: 'graph/v0', entities, relationships: edges})
  const renderer = await openRenderer(page, {
    renderer: 'dependencies',
    before: graph(relationships),
    after: graph([...relationships, uses('workspace:renderer', 'package:linkedom')]),
    filter: {query: '', changesOnly: true, ids: null},
  })
  const cards = renderer.frame.locator('svg.graph .graph-node[data-entity-id]')
  await expect(renderer.frame.locator('svg.graph')).toHaveAttribute('aria-label', 'Graph, 3 entities')
  await expect(cards).toHaveCount(3)
  expect(
    (await cards.evaluateAll(nodes => nodes.map(node => node.getAttribute('data-entity-id') ?? ''))).toSorted((a, b) => a.localeCompare(b)),
  ).toEqual(['package:linkedom', 'workspace:renderer', 'workspace:root'])
})

test("the Changes scope draws a shared package's edge from each dependent it draws, and counts the one it leaves out", async ({page}) => {
  // As a Composer bump of brick/math: the project, its database and its validation components each widen their
  // constraint on math, so each is drawn; a fourth dependent with no change is left out.
  const pkg = (id: string) => ({id: `package:${id}`, kind: 'external-package', label: id, data: {version: '1.0.0'}})
  const requires = (from: string, to: string, constraint: string) => ({
    id: `${from}>${to}`,
    kind: 'dependencies',
    label: constraint,
    from,
    to,
  })
  const [database, validation, other, math] = [pkg('database'), pkg('validation'), pkg('other'), pkg('math')]
  const project = {id: 'workspace:app', kind: 'workspace-package', label: 'app', data: {workspaceMember: true}}
  const graph = (constraint: string): Extraction => ({
    protocolVersion: 0,
    schema: 'graph/v0',
    entities: [project, database, validation, other, math],
    relationships: [
      ...[database, validation, other].map(item => requires(project.id, item.id, '^1')),
      ...[project, database, validation].map(item => requires(item.id, math.id, constraint)),
      requires(other.id, math.id, '^0.20'),
    ],
  })
  const renderer = await openRenderer(page, {
    renderer: 'dependencies',
    before: graph('^0.20'),
    after: graph('^0.20 || ^1.0'),
    comparisonMode: 'diff',
    filter: {query: '', changesOnly: true, ids: null},
  })
  const frame = renderer.frame
  await expect(frame.locator('svg.graph .graph-node[data-entity-id]')).toHaveCount(4)
  const from = (id: string) => frame.locator(`.graph-link[data-to="package:math"][data-from="${id}"]`)
  for (const id of ['workspace:app', 'package:database', 'package:validation']) await expect(from(id), id).toHaveCount(1)
  await expect(frame.locator('[data-entity-id="package:math"] [data-projections-context]').first()).toContainText('+1 dependent')
})

test('a version a lockfile drops, then pins again, reads as a change on the diff card', async ({page}) => {
  // Package.resolved loses a package's pin, then a later change pins it again.
  const lockfile = (version?: string): Extraction => ({
    protocolVersion: 0,
    schema: 'graph/v0',
    entities: [
      {id: 'workspace:app', kind: 'workspace-package', label: 'app', data: {workspaceMember: true}},
      {id: 'package:swift-issue-reporting', kind: 'external-package', label: 'swift-issue-reporting', data: version ? {version} : {}},
    ],
    relationships: [{id: 'uses', kind: 'dependencies', label: 'from: 1.0.0', from: 'workspace:app', to: 'package:swift-issue-reporting'}],
  })
  const detail = (renderer: {frame: FrameLocator}) =>
    renderer.frame.locator('[data-entity-id="package:swift-issue-reporting"] .node-detail')
  const dropped = await openRenderer(page, {renderer: 'dependencies', before: lockfile('2.1.0'), after: lockfile(), comparisonMode: 'diff'})
  await expect(detail(dropped).locator('.pk-svg-was')).toHaveText('2.1.0')
  await expect(detail(dropped).locator('.pk-svg-now')).toHaveCount(0)
  const pinned = await openRenderer(page, {renderer: 'dependencies', before: lockfile(), after: lockfile('2.1.2'), comparisonMode: 'diff'})
  await expect(detail(pinned).locator('.pk-svg-now')).toHaveText('2.1.2')
  await expect(detail(pinned).locator('.pk-svg-was')).toHaveCount(0)
})

test('a package holding a folded change is drawn neutral and says how many changes it holds', async ({page}) => {
  const stage = await openStage(page, harnessInspector(), {scenario: 'graph/mix-transitive-bump', comparisonMode: 'diff'})
  const card = stage.frame.locator('[data-entity-aliases*="package:plug"]')
  await expect(card).toHaveClass(/pk-holds-changes/u)
  await expect(card.locator('.pk-status-part')).toHaveText(['1 change below'])
  // Said the same way: the card itself is unchanged, and holds one change.
  await expect(card).toHaveAttribute('aria-label', /, Unchanged, 1 change below$/u)
})

test("a project's own change, such as its Ruby version, is a line on its diff card", async ({page}) => {
  const renderer = await openStage(page, harnessInspector(), {scenario: 'graph/bundler-ruby-update', comparisonMode: 'diff'})
  const card = renderer.frame.locator('[data-entity-id="project-root"]')
  await expect(card.locator('.node-field-key')).toHaveText(['ruby'])
  await expect(card.locator('.node-field-value')).toHaveText(['3.4.4p34 → 3.4.13'])
})

test("a Cargo workspace's summary counts its crates as packages while the Changes scope shows only workspace crates", async ({page}) => {
  // cargo-dependencies: every crate is a `package`, its workspace's flagged `workspaceMember`.
  const crate = (name: string, member: boolean) => ({
    id: `cargo:${name}:${member ? 'local' : '1.0.0'}`,
    kind: 'package',
    label: name,
    data: {version: member ? '0.1.0' : '1.0.0', workspaceMember: member},
  })
  const entities = [crate('app', true), crate('core', true), crate('errors', true), crate('serde', false), crate('anyhow', false)]
  const uses = (from: string, to: string) => ({id: `${from}>${to}`, kind: 'depends-on', from: `cargo:${from}`, to: `cargo:${to}`})
  const relationships = [uses('app:local', 'core:local'), uses('core:local', 'serde:1.0.0'), uses('errors:local', 'anyhow:1.0.0')]
  const graph = (edges: typeof relationships): Extraction => ({protocolVersion: 0, schema: 'graph/v0', entities, relationships: edges})
  // core starts using errors: the scope shows only workspace crates.
  const renderer = await openRenderer(page, {
    renderer: 'dependencies',
    before: graph(relationships),
    after: graph([...relationships, uses('core:local', 'errors:local')]),
    filter: {query: '', changesOnly: true, ids: null},
  })
  await expect(renderer.frame.locator('[data-entity-id="cargo:serde:1.0.0"]')).toHaveCount(0)
  await expect
    .poll(async () => (await renderer.state()).summary?.find(item => item.type !== 'fact' && item.kind === 'package')?.noun)
    .toEqual({singular: 'package', plural: 'packages'})
})

test('a shared package keeps the edge that pulls it in and counts its other dependents; selecting it brings them forward', async ({
  page,
}) => {
  const renderer = await openRenderer(page, {renderer: 'dependencies', before, after, comparisonMode: 'diff'})
  const frame = renderer.frame
  const edgesInto = (id: string) => frame.locator(`.graph-link[data-to="${id}"]`).count()
  // Express 5's packages fold into its card; with every package shown,
  // debug is pulled in by express first, and also used by body-parser, send and finalhandler: one edge, and a count of
  // the dependents whose edges it leaves out.
  await renderer.setOptions({transitive: true})
  const debug = frame.locator('[data-entity-id="package:debug"]')
  // The count describes the view around the card (the SDK's `contextAttribute`): beside its kind, or on a line of its own.
  await expect(debug.locator('[data-projections-context]').first()).toContainText(/\+\d+ dependents?/u)
  const primary = await edgesInto('package:debug')
  // Every dependency draws them all again, and with every edge drawn there is nothing to count.
  await renderer.setOptions({transitive: true, paths: true})
  await expect(debug.locator('[data-projections-context]')).toHaveCount(0)
  await expect.poll(() => edgesInto('package:debug')).toBeGreaterThan(primary)
  await renderer.setOptions({transitive: true, paths: false})
  await expect.poll(() => edgesInto('package:debug')).toBe(primary)
  // Selected, its dependents and dependencies come forward, drawn edge or not; everything else recedes.
  await renderer.select('package:debug')
  await expect(frame.locator('[data-entity-id="package:debug"]')).not.toHaveClass(/receded/u)
  await expect(frame.locator('[data-entity-id="package:body-parser"]')).not.toHaveClass(/receded/u)
  await expect(frame.locator('[data-entity-id="package:react"]')).toHaveClass(/receded/u)
  await expect(
    frame
      .locator('.graph-footer, [role="status"]')
      .filter({hasText: /packages? depends? on debug/u})
      .first(),
  ).toBeAttached()
})

test('a NuGet library with one target framework and long package names opens fitted in a 748px stage', async ({page}) => {
  // The size of a gallery slide: one project, its framework, five direct packages (two of them long dotted IDs) and a
  // transitive one, as a library moving from Polly to Polly.Core reads.
  const library = {before: fixture('nuget-library-before'), after: fixture('nuget-library-after')}
  const name = 'Microsoft.Extensions.DependencyInjection.Abstractions'
  // The stage is the slide's, whatever the device: a phone's page would hide part of it.
  await page.setViewportSize({width: 800, height: 700})
  for (const progress of [0, 1]) {
    const renderer = await openRenderer(page, {renderer: 'dependencies', ...library, progress, width: 748, height: 606})
    await renderer.measure('settle')
    const {canvases} = await renderer.measure<{
      canvases: {zoom: number; scrolls: boolean; outside: string[]; smallestText: number | null}[]
    }>('opening')
    // Fitted, every card in view and nothing to scroll sideways, at a size above the text floor.
    expect(
      canvases.map(({zoom, scrolls, outside}) => ({zoom, scrolls, outside})),
      `at ${progress}`,
    ).toEqual([{zoom: 1, scrolls: false, outside: []}])
    expect(canvases[0]?.smallestText, `at ${progress}`).toBeGreaterThanOrEqual(9)
    const frame = renderer.frame
    // The project and its framework are one card, not two columns: the framework's, named for its project.
    await expect(frame.locator('[data-entity-id^="nuget-project:"]')).toHaveCount(0)
    const project = frame.locator('[data-entity-id="nuget-target:Orders.Storage:net9.0"]')
    await expect(project.locator('.node-label')).toHaveText('Orders.Storage')
    await expect(project.locator('.node-detail')).toHaveText('net9.0')
    // A long dotted package ID wraps whole onto its card instead of being cut short.
    const card = frame.locator(`[data-entity-id="nuget-library:Orders.Storage:net9.0:${name.toLowerCase()}"]`)
    await expect(card.locator('.node-label')).toHaveText(name)
    await expect(card.locator('.node-label tspan')).toHaveCount(3)
    const surface = await card.locator('.node-surface').boundingBox()
    for (const line of await card.locator('.node-label tspan').all()) {
      const box = await line.boundingBox()
      if (!surface || !box) throw new Error('The card is not drawn.')
      expect(box.x + box.width).toBeLessThanOrEqual(surface.x + surface.width)
      expect(box.y + box.height).toBeLessThanOrEqual(surface.y + surface.height)
    }
  }
})

test('a NuGet diff of long dotted package names fits a 588px stage across, its text at the floor or larger', async ({page}) => {
  // The gallery's package-dependencies example in its stage at a 1280px window: three columns of cards (the project,
  // its packages, their folded transitive changes). The diff's cards share the width a long name's two wrapped lines
  // need (`labelLines`), as the other modes' do, not the widest card's, so the drawing fits across at the text floor.
  const workbench = {
    before: fixture('nuget-workbench-before'),
    after: fixture('nuget-workbench-after'),
  }
  await page.setViewportSize({width: 800, height: 700})
  const presentations = [
    {comparisonMode: 'diff', progress: 1},
    {comparisonMode: 'animated', progress: 0},
    {comparisonMode: 'animated', progress: 1},
  ] as const
  for (const {comparisonMode, progress} of presentations) {
    const where = `${comparisonMode} at ${progress}`
    const renderer = await openRenderer(page, {
      renderer: 'dependencies',
      ...workbench,
      comparisonMode,
      progress,
      width: 588,
      height: 640,
    })
    await renderer.measure('settle')
    const {canvases} = await renderer.measure<{
      canvases: {
        zoom: number
        scrolls: boolean
        outside: string[]
        smallestText: number | null
      }[]
    }>('opening')
    expect(
      canvases.map(({zoom, scrolls, outside}) => ({
        zoom,
        scrolls,
        outside,
      })),
      where,
    ).toEqual([{zoom: 1, scrolls: false, outside: []}])
    expect(canvases[0]?.smallestText, where).toBeGreaterThanOrEqual(7.95)
    // The long name still shows whole, wrapped after its dots.
    const label = renderer.frame.locator(
      '[data-entity-id="nuget-library:Workbench.Storage:net9.0:microsoft.extensions.logging.abstractions"] .node-label',
    )
    await expect(label.first()).toBeVisible()
    expect((await label.allTextContents()).join(''), where).toBe('Microsoft.Extensions.Logging.Abstractions')
  }
})

test("the host's selection, hover and filter of a project find it on its framework's card", async ({page}) => {
  const renderer = await openRenderer(page, {
    renderer: 'dependencies',
    before: fixture('nuget-library-before'),
    after: fixture('nuget-library-after'),
  })
  const project = 'nuget-project:Orders.Storage'
  const card = renderer.frame.locator('[data-entity-id="nuget-target:Orders.Storage:net9.0"]')
  const polly = renderer.frame.locator('[data-entity-id="nuget-library:Orders.Storage:net9.0:polly.core"]')
  await expect(card).toHaveAttribute('data-entity-aliases', JSON.stringify([project]))
  await renderer.select(project)
  await expect(card).toHaveClass(/\bselected\b/u)
  await expect(card).toHaveAttribute('data-projections-ring-selected', '')
  await renderer.hover(project)
  await expect(card).toHaveAttribute('data-projections-hovered', '')
  await renderer.filter({query: '', changesOnly: false, ids: [project], scope: null})
  await expect(polly).toHaveAttribute('data-projections-filtered', '')
  await expect(card).not.toHaveAttribute('data-projections-filtered', '')
})

test('a project and its framework, both annotated, badge their card side by side', async ({page}) => {
  await page.goto(harnessInspector().page({scenario: 'graph/nuget-library', annotate: '', mode: 'animated'}))
  await expect(page.locator('.ph')).toHaveAttribute('data-renderer-status', 'ready')
  const frame = page.frameLocator('iframe.ph-frame')
  const badges = ['nuget-project:Orders.Storage', 'nuget-target:Orders.Storage:net9.0'].map(id =>
    frame.locator(`[data-projections-annotation="${id}"]`),
  )
  for (const badge of badges) await expect(badge).toBeVisible()
  const [project, framework] = await Promise.all(badges.map(badge => badge.boundingBox()))
  if (!project || !framework) throw new Error('A badge is not drawn.')
  const overlaps = project.x < framework.x + framework.width && framework.x < project.x + project.width
  expect(overlaps && project.y < framework.y + framework.height && framework.y < project.y + project.height).toBe(false)
})

test('the first paint the renderer acknowledges is drawn at its final fit', async ({page}, info) => {
  test.skip(info.project.name !== 'chromium-desktop', 'Timing of the first acknowledgement, once.')
  // A member with a column of dependencies, taller than the stage measures before the renderer fills its frame:
  // a fit from then must never be acknowledged.
  const members = ['auth', 'billing', 'core', 'db', 'flags', 'mail', 'tokens'].map(name => `workspace:@acme/${name}`)
  const package_ = (id: string) => ({
    id,
    kind: 'package',
    label: id.slice('workspace:'.length),
    data: {version: '1.0.0', workspaceMember: true},
  })
  const graph = (names: string[]): Extraction => ({
    protocolVersion: 0,
    schema: 'graph/v0',
    entities: [package_('workspace:@acme/api'), ...names.map(package_)],
    relationships: names.map(to => ({id: `dependency:${to}`, kind: 'dependencies', from: 'workspace:@acme/api', to, label: 'workspace:*'})),
  })
  for (let run = 0; run < 5; run++) {
    await openRenderer(page, {renderer: 'dependencies', before: graph(members.slice(0, 5)), after: graph(members), progress: 0})
    // Read in the renderer document at once: a locator's round trips would give a late refit time to land.
    const document = page.frames().find(frame => frame !== page.mainFrame())!
    const scale = () => document.evaluate(() => globalThis.document.querySelector('svg.graph')?.getAttribute('data-scale'))
    const acknowledged = await scale()
    // Ten painted frames later, a late refit would have landed.
    await document.evaluate(
      () =>
        new Promise<void>(resolve => {
          let frames = 10
          const paint = () => {
            if (--frames > 0) requestAnimationFrame(paint)
            else resolve()
          }
          requestAnimationFrame(paint)
        }),
    )
    expect(await scale(), `run ${run}`).toBe(acknowledged)
  }
})

test('a fitted graph centred in its canvas still starts at the top of the frame', async ({page}) => {
  // A chain is wide and short: fitted to the width, it is centred down the canvas, below the frame's top.
  const names = ['api', 'auth', 'billing', 'core', 'db', 'flags', 'mail'].map(name => `workspace:@acme/${name}`)
  const extraction: Extraction = {
    protocolVersion: 0,
    schema: 'graph/v0',
    entities: names.map(id => ({
      id,
      kind: 'package',
      label: id.slice('workspace:'.length),
      data: {version: '1.0.0', workspaceMember: true},
    })),
    relationships: names
      .slice(1)
      .map((to, index) => ({id: `dependency:${to}`, kind: 'dependencies', from: names[index]!, to, label: 'workspace:*'})),
  }
  const renderer = await openRenderer(page, {renderer: 'dependencies', extraction, height: 650})
  await renderer.measure('settle')
  const graph = await renderer.frame.locator('svg.graph').boundingBox()
  expect(graph!.y, 'the drawing is centred below the top').toBeGreaterThan(8)
  expect((await renderer.measure<{top: number; element: string}>('contentTop')).top).toBeLessThanOrEqual(8)
})

test('in a view where nothing can be selected, hovering or tapping a package draws no ring', async ({page}) => {
  const renderer = await openRenderer(page, {renderer: 'dependencies', before, after, progress: 1, selectable: false})
  const card = renderer.frame.locator('[data-entity-id="package:express"]')
  const ring = () =>
    card.evaluate(node => {
      const edge = node.querySelector('[data-projections-edge]') ?? node
      const style = getComputedStyle(edge)
      return `${style.stroke} ${style.strokeWidth}`
    })
  const resting = await ring()
  await card.hover()
  await renderer.measure('settle')
  expect(await ring()).toBe(resting)
  await card.click()
  await renderer.measure('settle')
  expect(await ring()).toBe(resting)
  // Where something can be selected, the same hover rings it.
  await renderer.setEnvironment({selectable: true})
  await page.mouse.move(0, 0)
  await card.hover()
  await expect.poll(ring).not.toBe(resting)
})
