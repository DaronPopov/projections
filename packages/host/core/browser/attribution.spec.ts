import {test, expect, type Page} from '@playwright/test'
import {explorer, swapPair} from './harness.js'

async function open(page: Page, query: string) {
  await page.goto(explorer(query))
  await expect(page.locator('.ph-explorer')).toBeVisible()
}

const lead = (page: Page) => page.getByRole('note', {name: 'Not only the code changed'})

test('a comparison whose recipe changed leads with it, before every other notice, and says it once', async ({page}) => {
  await open(page, 'recipe&renderer=none')
  await expect(lead(page)).toBeVisible()
  await expect(lead(page)).toContainText("The extractor's configuration changed (rewrite.yml):")
  await expect(lead(page)).toContainText('may come from it rather than from the code.')
  await expect(lead(page).locator('code')).toHaveText('rewrite.yml')
  // Before the renderer notice (no renderer here) and the other notices: the first band under the toolbar.
  const bands = page.locator('.ph > [data-slot="alert"]')
  await expect(bands.first()).toHaveClass(/ph-attribution/u)
  await expect(page.getByText('may come from it rather than from the code.')).toHaveCount(1)
})

test('swapped, a comparison whose recipe changed still leads with it, once', async ({page}) => {
  await open(page, 'recipe&renderer=none')
  await expect(lead(page)).toBeVisible()
  await swapPair(page)
  await expect(lead(page)).toContainText("The extractor's configuration changed (rewrite.yml):")
  await expect(page.getByText('may come from it rather than from the code.')).toHaveCount(1)
})

test('a comparison of the code alone leads with nothing about what produced it', async ({page}) => {
  await open(page, 'renderer=none')
  await expect(page.locator('.ph-explorer .ph')).toBeVisible()
  await expect(lead(page)).toHaveCount(0)
  await expect(page.getByText(/saved before Projections recorded/u)).toHaveCount(0)
})
