import {expect, test} from '@playwright/test'
import {openStage, type EntitySample, type NestedAccent} from '@githubnext/projections-renderer-testing/playwright'
import {harnessInspector} from '@githubnext/projections-renderer-harness/playwright'

/**
 * Change hues never stack: no change color is drawn directly on a background of another. A modified item keeps its
 * hue on its edge and status band and draws what changed inside it on a neutral body. The renderer checks hold every
 * scenario to it (`nested-accents`); these cases show the probe finds the stacking it guards against, by filling the
 * container in its change hue under what changed in it.
 */
const cases = [
  {
    key: 'graph/npm-react-update',
    what: 'a modified card around its old and new values',
    restore: '.pk .graph-node .node-emphasis.modified { fill: var(--amber-soft) !important }',
  },
  {
    key: 'agentic-workflows/docs-bot',
    what: 'a modified card around its added and removed pills',
    restore: '.pk .pk-region[data-change="modified"] { background-color: var(--amber-soft) !important }',
  },
  {
    key: 'database/django-library',
    what: 'a modified row around its old value',
    restore: '.pk .database-row.pk-region[data-change="modified"] { background-color: var(--amber-soft) !important }',
  },
  {
    key: 'api/http-client-major-release',
    what: "a modified declaration's status band beside its added fragments",
    restore: '.pk .api-declaration[data-change="modified"] { background-color: var(--amber-soft) !important }',
  },
]

const crossing = (nestings: NestedAccent[]) => nestings.filter(({outer, inner}) => inner.family !== outer.family)

for (const {key, what, restore} of cases) {
  test(`${key}: the diff draws ${what} on neutral, and the probe finds the stacking when it isn't`, async ({page}, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium-desktop', 'The probe reads computed styles, the same in every engine.')
    const stage = await openStage(page, harnessInspector(), {scenario: key, progress: 1, comparisonMode: 'diff'})
    await stage.measure('settle')
    expect(crossing(await stage.measure<NestedAccent[]>('accents'))).toEqual([])
    await stage.frame.locator('head').evaluate((head, css) => {
      const style = document.createElement('style')
      style.textContent = css
      head.append(style)
    }, restore)
    await stage.measure('settle')
    expect(crossing(await stage.measure<NestedAccent[]>('accents')).length).toBeGreaterThan(0)
  })
}

test('the probe finds a hue on a filled shape or a tinted box, never on an edge, a neutral body or a category', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop', 'The probe reads computed styles, the same in every engine.')
  const stage = await openStage(page, harnessInspector(), {scenario: 'graph/npm-react-update', progress: 1, comparisonMode: 'diff'})
  await stage.frame.locator('.pk').evaluate(root => {
    const probe = document.createElement('div')
    probe.innerHTML = `
      <svg width="300" height="240" class="nesting-probe">
        <path class="nesting-probe-filled" d="M 10 10 H 290 V 110 H 10 Z" style="fill: var(--projections-color-modified-muted)" />
        <line class="nesting-probe-on-fill" x1="40" y1="60" x2="200" y2="60" style="stroke: var(--projections-color-removed); stroke-width: 2px" />
        <path class="nesting-probe-outline" d="M 10 130 H 290 V 230 H 10 Z" style="fill: none; stroke: var(--projections-color-modified); stroke-width: 2px" />
        <line class="nesting-probe-in-outline" x1="40" y1="180" x2="200" y2="180" style="stroke: var(--projections-color-removed); stroke-width: 2px" />
      </svg>
      <div class="nesting-probe-card" style="background: var(--projections-color-modified-muted)">
        <span class="nesting-probe-gain" style="background: var(--projections-color-added-muted)">+</span>
        <span data-projections-category="probe" style="background: var(--projections-chart-1)">
          <span class="nesting-probe-on-category" style="background: var(--projections-color-added-muted)">+</span>
        </span>
        <span class="nesting-probe-body" style="background: var(--projections-color-surface-raised)">
          <span class="nesting-probe-on-body" style="color: var(--projections-color-removed)">−</span>
        </span>
      </div>`
    root.prepend(probe)
  })
  const found = crossing(await stage.measure<NestedAccent[]>('accents')).map(({outer, inner}) => `${inner.element} in ${outer.element}`)
  expect(found).toEqual(
    expect.arrayContaining([
      'line.nesting-probe-on-fill in path.nesting-probe-filled',
      'span.nesting-probe-gain in div.nesting-probe-card',
    ]),
  )
  expect(found.filter(line => /nesting-probe-(?:in-outline|on-category|on-body)/u.test(line))).toEqual([])
})

test('the probe reads a background drawn in a pseudo-element or a gradient, and no shadow', async ({page}, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop', 'The probe reads computed styles, the same in every engine.')
  const stage = await openStage(page, harnessInspector(), {scenario: 'graph/npm-react-update', progress: 1, comparisonMode: 'diff'})
  await stage.frame.locator('.pk').evaluate(root => {
    const probe = document.createElement('div')
    probe.innerHTML = `
      <style>
        .nesting-probe-edge { position: relative; }
        .nesting-probe-edge::before { content: ''; position: absolute; inset: 0; z-index: -1; background: var(--projections-color-modified-muted); }
      </style>
      <div class="nesting-probe-edge"><span class="nesting-probe-a" style="background: var(--projections-color-added-muted)">+</span></div>
      <div class="nesting-probe-shadow" style="box-shadow: 0 0 0 1px var(--projections-color-removed)">
        <span class="nesting-probe-b" style="background: var(--projections-color-added-muted)">+</span>
      </div>
      <div class="nesting-probe-gradient" style="background-image: linear-gradient(var(--projections-color-modified-muted), var(--projections-color-modified-muted))">
        <span class="nesting-probe-c" style="background: var(--projections-color-added-muted)">+</span>
      </div>`
    root.prepend(probe)
  })
  const found = crossing(await stage.measure<NestedAccent[]>('accents')).map(({outer, inner}) => `${inner.element} in ${outer.element}`)
  expect(found).toEqual(
    expect.arrayContaining([
      'span.nesting-probe-a in div.nesting-probe-edge::before',
      'span.nesting-probe-c in div.nesting-probe-gradient',
    ]),
  )
  // A shadow is an edge round the box, not a background under what it holds.
  expect(found.filter(line => line.includes('nesting-probe-b'))).toEqual([])
})

test("an entity's paint includes what it draws in its pseudo-elements, so a hue left there at an endpoint shows", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop', 'The probe reads computed styles, the same in every engine.')
  const stage = await openStage(page, harnessInspector(), {scenario: 'agentic-workflows/docs-bot', progress: 1, comparisonMode: 'diff'})
  await stage.measure('settle')
  const paints = async () => Object.fromEntries((await stage.measure<EntitySample[]>('samples')).map(sample => [sample.key, sample.paint]))
  const before = await paints()
  // An HTML entity (SVG elements draw no pseudo-elements): its paint starts with its upper-case tag name.
  const id = Object.keys(before).find(key => /^[A-Z]/u.test(before[key] ?? '')) ?? ''
  await stage.frame.locator('head').evaluate((head, entity) => {
    const style = document.createElement('style')
    style.textContent = `[data-entity-id="${CSS.escape(entity)}"]::after { content: ''; display: block; height: 2px; background: var(--projections-color-added); }`
    head.append(style)
  }, id)
  expect((await paints())[id]).not.toBe(before[id])
})

test('the probe reads every hue of a gradient, and exempts a categorical background however it is drawn', async ({page}, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop', 'The probe reads computed styles, the same in every engine.')
  const stage = await openStage(page, harnessInspector(), {scenario: 'graph/npm-react-update', progress: 1, comparisonMode: 'diff'})
  await stage.frame.locator('.pk').evaluate(root => {
    const probe = document.createElement('div')
    probe.innerHTML = `
      <style>
        .nesting-probe-swatch { position: relative; }
        .nesting-probe-swatch::after { content: ''; position: absolute; inset: 0; background: var(--projections-color-modified-muted); }
      </style>
      <div class="nesting-probe-forward" style="background-image: linear-gradient(var(--projections-color-added-muted), var(--projections-color-removed-muted))">
        <span class="nesting-probe-d" style="background: var(--projections-color-added-muted)">+</span>
      </div>
      <div class="nesting-probe-backward" style="background-image: linear-gradient(var(--projections-color-removed-muted), var(--projections-color-added-muted))">
        <span class="nesting-probe-e" style="background: var(--projections-color-added-muted)">+</span>
      </div>
      <div class="nesting-probe-swatch" data-projections-category="probe-swatch" style="background-image: linear-gradient(var(--projections-color-modified-muted), var(--projections-color-modified-muted))">
        <span class="nesting-probe-f" style="background: var(--projections-color-added-muted)">+</span>
      </div>`
    root.prepend(probe)
  })
  const found = crossing(await stage.measure<NestedAccent[]>('accents')).map(({outer, inner}) => `${inner.element} in ${outer.element}`)
  expect(found).toEqual(
    expect.arrayContaining(['span.nesting-probe-d in div.nesting-probe-forward', 'span.nesting-probe-e in div.nesting-probe-backward']),
  )
  expect(found.filter(line => line.includes('nesting-probe-swatch'))).toEqual([])
})

test("an entity's text and categories include its pseudo-elements: generated text, and a categorical colour drawn there", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop', 'The probe reads computed styles, the same in every engine.')
  const stage = await openStage(page, harnessInspector(), {scenario: 'agentic-workflows/docs-bot', progress: 1, comparisonMode: 'diff'})
  await stage.measure('settle')
  const shown = async () => new Map((await stage.measure<EntitySample[]>('samples')).map(sample => [sample.key, sample]))
  const before = await shown()
  const id = [...before].find(([, sample]) => /^[A-Z]/u.test(sample.paint))?.[0] ?? ''
  const style = await stage.frame.locator('head').evaluateHandle((head, entity) => {
    const element = document.createElement('style')
    const selector = `[data-entity-id="${CSS.escape(entity)}"]`
    // Important: the entity may draw an `::after` of its own (a kit frame's edge), whose rule is more specific.
    element.textContent = `${selector}::after { content: 'Added' !important; }`
    head.append(element)
    document.querySelector(selector)?.setAttribute('data-projections-category', 'probe')
    return element
  }, id)
  const added = (await shown()).get(id)
  expect(added?.text).toContain('Added')
  await style.evaluate((element: HTMLStyleElement) => {
    element.textContent = element.textContent.replace(
      "'Added' !important",
      "'Removed' !important; background: var(--projections-chart-2) !important",
    )
  })
  const removed = (await shown()).get(id)
  expect(removed?.text).not.toBe(added?.text)
  expect(removed?.categories['probe::after']).not.toBe(added?.categories['probe::after'])
})
