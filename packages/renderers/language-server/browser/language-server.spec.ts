import {readFileSync} from 'node:fs'
import {expect, test} from '@playwright/test'
import type {Extraction} from '@githubnext/projections-schemas'
import {openRenderer} from '@githubnext/projections-renderer-harness/playwright'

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
