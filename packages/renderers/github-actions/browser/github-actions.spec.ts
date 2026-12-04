import {readFileSync} from 'node:fs'
import {expect, test, type Page} from '@playwright/test'
import type {Extraction} from '@githubnext/projections-schemas'
import {compare, openRenderer, type RendererHandle} from '@githubnext/projections-renderer-harness/playwright'

const isExtraction = (value: unknown): value is Extraction =>
  typeof value === 'object' && value !== null && 'entities' in value && 'relationships' in value

/** The extractor's golden extraction of a fixture. */
function fixture(name: string): Extraction {
  const url = new URL(`../../../extractors/github-actions-jobs/tests/fixtures/${name}.expected.json`, import.meta.url)
  const value: unknown = JSON.parse(readFileSync(url, 'utf8'))
  if (!isExtraction(value)) throw new Error(`${name} is not an extraction`)
  return value
}

async function open(page: Page, before: Extraction, after: Extraction, mode: 'diff' | 'before' | 'after' | 'one') {
  if (mode === 'one') return openRenderer(page, {renderer: 'github-actions', extraction: after})
  const comparison = await compare(before, after)
  return openRenderer(page, {
    renderer: 'github-actions',
    before,
    after,
    comparison,
    ...(mode === 'diff'
      ? {comparisonMode: 'diff' as const}
      : {comparisonMode: 'side-by-side' as const, progress: mode === 'before' ? 0 : 1}),
  })
}

/** Every card's box: none overlaps another, and every arrow is drawn. */
async function layout(renderer: RendererHandle) {
  const read = await renderer.frame.locator('.gha-canvas').evaluate(canvas => ({
    cards: [...canvas.querySelectorAll<HTMLElement>('.gha-node')].map(node => {
      const box = node.getBoundingClientRect()
      return {
        id: node.dataset.ghaNode ?? '',
        top: box.top,
        bottom: box.bottom,
        left: box.left,
        right: box.right,
        hidden: getComputedStyle(node).visibility === 'hidden',
      }
    }),
    arrows: canvas.querySelectorAll('.gha-arrow').length,
  }))
  for (const [index, card] of read.cards.entries()) {
    expect(card.hidden, `${card.id} is placed`).toBe(false)
    for (const other of read.cards.slice(index + 1)) {
      const apart =
        card.right <= other.left + 0.5 || other.right <= card.left + 0.5 || card.bottom <= other.top + 0.5 || other.bottom <= card.top + 0.5
      expect(apart, `${card.id} overlaps ${other.id}`).toBe(true)
    }
  }
  return read
}

test('one revision draws the start, every job and the matrix as a grid of named runs', async ({page}) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  const extraction = fixture('matrix/after')
  const renderer = await open(page, extraction, extraction, 'one')
  const read = await layout(renderer)
  expect(read.cards.map(card => card.id).toSorted()).toEqual(['job:analyze', 'job:build', 'trigger:on'])
  expect(read.arrows).toBe(2)
  const runs = renderer.frame.locator('[data-entity-id="job:build"] .pk-matrix-cell')
  await expect(runs).toHaveCount(6)
  await expect(runs.first()).toHaveAttribute('title', 'Build on windows-latest for 10.0 TransparentCompiler')
  await expect(renderer.frame.locator('[data-entity-id="trigger:on"]')).toContainText('nightly')
  expect(errors).toEqual([])
})

test('the diff reads a matrix losing a dimension’s values as columns leaving, dashed', async ({page}) => {
  const renderer = await open(page, fixture('matrix/before'), fixture('matrix/after'), 'diff')
  await layout(renderer)
  const build = renderer.frame.locator('[data-entity-id="job:build"]')
  await expect(build.locator('thead .pk-matrix-value[data-change="removed"]')).toHaveCount(4)
  await expect(build.locator('.pk-matrix-cell[data-change="removed"]')).toHaveCount(12)
  await expect(build.locator('.pk-matrix-cell:not([data-change])')).toHaveCount(6)
  const outline = await build
    .locator('.pk-matrix-cell[data-change="removed"]')
    .first()
    .evaluate(cell => getComputedStyle(cell).outlineStyle)
  expect(outline).toBe('dashed')
  // Only removal is dashed: what stays, and an excluded gap, never is.
  const kept = await build
    .locator('.pk-matrix-cell:not([data-change])')
    .first()
    .evaluate(cell => getComputedStyle(cell).outlineStyle)
  expect(kept).not.toBe('dashed')
})

test('a pipeline’s needs are arrows, and its diff marks the jobs and needs that arrive and leave', async ({page}) => {
  const renderer = await open(page, fixture('pipeline/before'), fixture('pipeline/after'), 'diff')
  const read = await layout(renderer)
  expect(read.cards).toHaveLength(10)
  await expect(renderer.frame.locator('[data-entity-id="job:sign"][data-change="added"]')).toHaveCount(1)
  await expect(renderer.frame.locator('.gha-arrow[data-change="removed"]')).toHaveCount(2)
  await expect(renderer.frame.locator('[data-entity-id="job:test"] .pk-matrix-cell[data-vacant]')).toHaveCount(1)
  await expect(renderer.frame.locator('[data-entity-id="job:build"] .gha-expression')).toContainText('fromJSON')
})

test('each side-by-side pane draws its own revision', async ({page}) => {
  const before = await open(page, fixture('pipeline/before'), fixture('pipeline/after'), 'before')
  expect((await layout(before)).cards).toHaveLength(8)
  const after = await open(page, fixture('pipeline/before'), fixture('pipeline/after'), 'after')
  expect((await layout(after)).cards).toHaveLength(10)
})

test('every card keeps its surface whatever its change, in light and dark', async ({page}) => {
  const states = new Set<string>()
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({colorScheme: scheme})
    for (const [before, after] of [
      ['matrix/before', 'matrix/after'],
      ['pipeline/before', 'pipeline/after'],
      // Reversed, its added cards are removed ones.
      ['pipeline/after', 'pipeline/before'],
    ] as const) {
      const renderer = await open(page, fixture(before), fixture(after), 'diff')
      const cards = await renderer.frame.locator('.gha-node > .pk-entity-card').evaluateAll(nodes =>
        nodes.map(node => ({
          id: node.getAttribute('data-entity-id'),
          change: node.getAttribute('data-change') ?? 'unchanged',
          background: getComputedStyle(node).backgroundColor,
        })),
      )
      const surfaces = new Set(cards.map(card => card.background))
      // One surface under every card (a change layers its tint over it), and an opaque one: the stage never shows through.
      expect([...surfaces], `${scheme} ${before}: ${JSON.stringify(cards)}`).toHaveLength(1)
      expect([...surfaces][0]).not.toMatch(/rgba\(.*, 0\)|transparent/u)
      for (const card of cards) states.add(card.change)
      // Only a changed card reserves its status footer in the diff.
      await expect(renderer.frame.locator('.gha-node > .pk-entity-card:not([data-change]) > .pk-change-footer')).toHaveCount(0)
    }
  }
  expect([...states].toSorted(), 'the fixtures cover every change state').toEqual(['added', 'modified', 'removed', 'unchanged'])
})

test('the diff draws a need rewired between other jobs as its old link leaving and its new one arriving', async ({page}) => {
  const after = fixture('pipeline/after')
  const before = structuredClone(after)
  // A need from a job nothing precedes, reaching another job before: rewiring it can't close a cycle.
  const preceded = new Set(before.relationships.map(item => item.to))
  const need = before.relationships.find(item => !preceded.has(item.from))
  if (!need) throw new Error('the pipeline has a first job')
  const other = before.entities.find(item => item.kind === 'job' && ![need.from, need.to].includes(item.id))
  if (!other) throw new Error('the pipeline has another job')
  need.to = other.id
  const renderer = await open(page, before, after, 'diff')
  await layout(renderer)
  const parts = renderer.frame.locator(`.gha-arrow[data-entity-id="${need.id}"]`)
  await expect(parts).toHaveCount(2)
  await expect(parts.and(renderer.frame.locator('[data-change="removed"]'))).toHaveCount(1)
  await expect(parts.and(renderer.frame.locator('[data-change="added"]'))).toHaveCount(1)
})

test('a view opens on the job the host asks it to focus', async ({page}) => {
  await page.setViewportSize({width: 420, height: 480})
  const extraction = fixture('pipeline/after')
  const plain = await openRenderer(page, {renderer: 'github-actions', extraction})
  const lowest = await plain.frame.locator('.gha-node').evaluateAll(nodes =>
    nodes
      .map(node => ({
        id: node.querySelector('[data-entity-id]')?.getAttribute('data-entity-id') ?? '',
        top: node.getBoundingClientRect().top,
      }))
      .reduce((low, item) => (item.top > low.top ? item : low)),
  )
  const visible = async (renderer: RendererHandle) =>
    renderer.frame.locator('.gha-scroll').evaluate((scroller, id) => {
      const card = scroller.querySelector(`[data-entity-id="${id}"]`)?.getBoundingClientRect()
      const view = scroller.getBoundingClientRect()
      return card !== undefined && card.bottom > view.top && card.top < view.bottom && card.right > view.left && card.left < view.right
    }, lowest.id)
  expect(await visible(plain), `${lowest.id} starts below the opening view`).toBe(false)
  const focused = await openRenderer(page, {renderer: 'github-actions', extraction, focus: {id: lowest.id}})
  expect(await visible(focused), `${lowest.id} is in the opening view`).toBe(true)
})

test('a wide workflow’s diff opens on its changed jobs, each layer’s changes first', async ({page}) => {
  await page.setViewportSize({width: 1280, height: 800})
  const renderer = await open(page, fixture('wide/before'), fixture('wide/after'), 'diff')
  await layout(renderer)
  const changed = ['job:docs', 'job:types-legacy', 'job:unit']
  const seen = await renderer.frame.locator('.gha-scroll').evaluate((scroller, ids) => {
    const view = scroller.getBoundingClientRect()
    return ids.filter(id => {
      const card = scroller.querySelector(`[data-entity-id="${id}"]`)?.getBoundingClientRect()
      return card !== undefined && card.left >= view.left && card.right <= view.right && card.top >= view.top && card.bottom <= view.bottom
    })
  }, changed)
  expect(seen.toSorted(), 'every changed job is wholly in the opening view').toEqual(changed)
})

test('a matrix listed by include wraps its runs rather than widening its card', async ({page}) => {
  const renderer = await open(page, fixture('release/before'), fixture('release/after'), 'diff')
  await layout(renderer)
  const width = await renderer.frame.locator('[data-entity-id="job:build-release"]').evaluate(card => card.getBoundingClientRect().width)
  expect(width, 'the card is about as wide as its facts, not its 16 runs side by side').toBeLessThan(900)
  await expect(renderer.frame.locator('[data-entity-id="job:build-release"] .gha-run')).toHaveCount(16)
})

test('jobs that share every relationship wrap together, so a workflow of many jobs is narrower', async ({page}) => {
  const extraction = fixture('many/after')
  const renderer = await open(page, extraction, extraction, 'one')
  const read = await layout(renderer)
  // Five jobs started by the trigger and needed by nothing: one block, in rows rather than one row of five.
  const ids = new Set(['job:compliance', 'job:fuzz', 'job:generated-parser', 'job:mixins', 'job:unit-386'])
  const leaves = read.cards.filter(card => ids.has(card.id))
  expect(leaves).toHaveLength(5)
  expect(new Set(leaves.map(card => Math.round(card.top))).size).toBeGreaterThan(1)
  expect(new Set(leaves.map(card => Math.round(card.left))).size).toBeLessThan(5)
})

/** An arrow's shaft as its first and last points. */
async function shaft(renderer: RendererHandle, id: string) {
  const d = await renderer.frame.locator(`.gha-arrow[data-entity-id="${id}"] .gha-arrow-shaft`).getAttribute('d')
  const numbers = [...(d ?? '').matchAll(/-?\d+(?:\.\d+)?/gu)].map(match => Number(match[0]))
  return {
    start: {x: numbers[0] ?? Number.NaN, y: numbers[1] ?? Number.NaN},
    end: {x: numbers.at(-2) ?? Number.NaN, y: numbers.at(-1) ?? Number.NaN},
  }
}

test('a trigger with one arrow sits in line with the job it starts, its arrow straight', async ({page}) => {
  // The matrix workflow with only its wide build job: the triggers card's single arrow reaches it.
  const extraction = structuredClone(fixture('matrix/after'))
  extraction.entities = extraction.entities.filter(item => item.id !== 'job:analyze')
  extraction.relationships = extraction.relationships.filter(item => item.to !== 'job:analyze' && item.from !== 'job:analyze')
  const [arrow] = extraction.relationships
  if (extraction.relationships.length !== 1 || !arrow) throw new Error('one arrow, from the triggers card')
  const renderer = await open(page, extraction, extraction, 'one')
  await layout(renderer)
  const {start, end} = await shaft(renderer, arrow.id)
  expect(Math.abs(start.x - end.x), `${JSON.stringify({start, end})} runs straight down`).toBeLessThan(0.5)
})
