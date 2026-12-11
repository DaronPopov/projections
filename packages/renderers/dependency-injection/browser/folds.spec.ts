import {expect, test} from '@playwright/test'
import {openStage} from '@githubnext/projections-renderer-testing/playwright'
import {harnessInspector} from '@githubnext/projections-renderer-harness/playwright'

/**
 * A large container grouped by module, in diff mode: a fold opened from the keyboard keeps the person's place. Its
 * module's frame label (which folds it again) takes focus, in view, and the composition is drawn at the scale it was;
 * folding it again from the label gives focus back to its card, in view.
 */
test('dependency-injection/grouped-modules: opening and folding a module keeps focus on it, in view, at the scale it was', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'chromium-desktop', 'One engine measures the stage.')
  const stage = await openStage(page, harnessInspector(), {scenario: 'dependency-injection/grouped-modules', comparisonMode: 'diff'})
  await stage.measure('settle')
  const frame = stage.frame
  // A card drawn throughout: its width is the scale drawn.
  const kept = frame.locator('[data-unit-id="service:Feature00Module:class:Feature00Client004"]')
  const widthOf = async () => (await kept.boundingBox())?.width ?? 0
  const card = frame.locator('[data-unit-id="fold:Feature06Module"]')
  await card.focus()
  const width = await widthOf()
  await page.keyboard.press('Enter')
  const label = frame.locator('[data-module="Feature06Module"] [role="button"]')
  await expect(label).toBeFocused()
  await expect(card).toHaveCount(0)
  await expect(label).toBeInViewport()
  // Laid out again, the composition is drawn at the scale it was, whatever its new fit.
  expect(Math.abs((await widthOf()) - width), 'drawn at the scale it was').toBeLessThan(0.5)
  await page.keyboard.press('Enter')
  await expect(card).toBeFocused()
  await expect(card).toBeInViewport()
  expect(width).toBeGreaterThan(0)
})
