import {readFileSync} from 'node:fs'
import {expect, test} from '@playwright/test'
import type {Extraction} from '@githubnext/projections-schemas'
import {openRenderer, type RendererHandle} from '@githubnext/projections-renderer-harness/playwright'
import {changeEdges} from '../../kit/browser/invariants/runs.js'

const isExtraction = (value: unknown): value is Extraction =>
  typeof value === 'object' && value !== null && 'schema' in value && value.schema === 'graph/v0'

function fixture(name: string): Extraction {
  const parsed: unknown = JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), 'utf8'))
  if (!isExtraction(parsed)) throw new Error(`fixtures/${name}.json isn't a graph/v0 extraction`)
  return parsed
}
const today = fixture('fsautocomplete')
const before = fixture('fsautocomplete-0.78.5')

// The whole real extraction (91 messages, 30 payload types) is ready and painted well inside the host's 10 second
// readiness limit, as one revision and as a comparison.
test('the full FsAutoComplete extraction opens promptly', async ({page}) => {
  const started = Date.now()
  const renderer = await openRenderer(page, {renderer: 'language-server', extraction: today})
  expect(Date.now() - started).toBeLessThan(5000)
  await expect(renderer.frame.locator('.lsf-area')).toHaveCount(3)
  await expect(renderer.frame.locator('[data-entity-id="message:fsharp/signature"]')).toBeVisible()
})

test('the comparison with 0.78.5 opens promptly, in the diff', async ({page}) => {
  const started = Date.now()
  const renderer = await openRenderer(page, {renderer: 'language-server', before, after: today, comparisonMode: 'diff'})
  expect(Date.now() - started).toBeLessThan(5000)
  await expect(renderer.frame.locator('[data-entity-id="message:test/runTests"][data-change="added"]')).toBeVisible()
  await expect(renderer.frame.locator('[data-entity-id="message:textDocument/inlineValue"][data-change="removed"]')).toBeVisible()
})

/** The comparison's changed entities: what the host's Changes scope lays out. */
function changedIds(): string[] {
  const was = new Map(before.entities.map(entity => [entity.id, JSON.stringify(entity)]))
  const now = new Map(today.entities.map(entity => [entity.id, JSON.stringify(entity)]))
  return [...new Set([...was.keys(), ...now.keys()])].filter(id => was.get(id) !== now.get(id))
}

/**
 * How the panels sit and read: each panel's box, whether a lone panel spans the row, every truncated label (text
 * clipped though its panel has room), and how far each status sits from the content before it in its row.
 */
async function layout(renderer: RendererHandle) {
  return renderer.frame.locator('.lsf-panels').evaluate(panels => {
    const width = panels.getBoundingClientRect().width
    const boxes = [...panels.children].map(panel => panel.getBoundingClientRect())
    const clipped = [...panels.querySelectorAll<HTMLElement>('.pk-truncate, .lsf-type-use')]
      .filter(label => label.scrollWidth > label.clientWidth + 1)
      .map(label => label.textContent)
    const gaps = [...panels.querySelectorAll('.lsf-status')].flatMap(status => {
      const row = status.parentElement
      if (!row) return []
      const content = [...row.querySelectorAll('.lsf-name, .lsf-params, .lsf-result, .lsf-type-name, .lsf-type-use')]
      if (!content.length || !status.textContent) return []
      return [status.getBoundingClientRect().left - Math.max(...content.map(part => part.getBoundingClientRect().right))]
    })
    return {width, boxes: boxes.map(box => ({left: box.left, width: box.width})), clipped, gaps}
  })
}

for (const width of [1800, 1680, 1280, 390]) {
  test(`at ${width}px the panels share one column width, nothing wider than a phone is clipped and statuses sit by their rows`, async ({
    page,
  }) => {
    await page.setViewportSize({width: width + 40, height: 1000})
    for (const changes of [false, true]) {
      const renderer = await openRenderer(page, {renderer: 'language-server', before, after: today, comparisonMode: 'diff', width})
      if (changes) await renderer.filter({query: '', changesOnly: true, ids: null, scope: changedIds()})
      await expect(renderer.frame.locator('.lsf-area')).toHaveCount(changes ? 1 : 3)
      const measured = await layout(renderer)
      const scope = changes ? 'Changes' : 'All'
      // Never a panel alone in half the row beside empty space: one panel spans it, and two or more fill its columns.
      const [lone] = measured.boxes
      if (measured.boxes.length === 1 && lone) expect(lone.width, scope).toBeGreaterThan(measured.width - 1)
      else expect(Math.max(...measured.boxes.map(box => box.left + box.width)), scope).toBeGreaterThan(measured.width - 1)
      // A phone has no room for a long type; anywhere wider, nothing is clipped.
      if (width > 390) expect(measured.clipped, `${scope}: clipped labels`).toEqual([])
      for (const gap of measured.gaps) expect(gap, `${scope}: a status's distance from its row`).toBeLessThan(48)
      expect(await renderer.frame.locator('.pk').evaluate(changeEdges), `${scope}: change edges`).toEqual([])
    }
  })
}
