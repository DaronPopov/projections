import {expect, test} from '@playwright/test'
import {openStage} from '@githubnext/projections-renderer-testing/playwright'
import {harnessInspector} from '@githubnext/projections-renderer-harness/playwright'

/**
 * A composition that registers nothing has no canvas: its stage holds its message at the message's own height, in a
 * content-sized phone frame too, and stays mounted, so the same frame then fits a composition it is given, and the
 * message again after it.
 */
test('dependency-injection/empty: the message fits its stage, which then fits a composition shown in the same frame', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'chromium-mobile', 'A content-sized phone frame; one project runs it.')
  const empty = await openStage(page, harnessInspector(), {scenario: 'dependency-injection/empty', reuse: true})
  await empty.measure('settle')
  await expect(empty.frame.locator('.empty-state')).toContainText('This composition registers no services.')
  await expect(empty.frame.locator('[data-zoom]')).toHaveCount(0)
  // The host gives the frame the height the view reports once it has it.
  const scroller = empty.frame.locator('.di-scroll')
  await expect.poll(() => scroller.evaluate(element => element.scrollHeight - element.clientHeight)).toBeLessThanOrEqual(1)

  const stage = await openStage(page, harnessInspector(), {scenario: 'dependency-injection/orders-single', reuse: true})
  await stage.measure('settle')
  await expect.poll(async () => Number(await stage.frame.locator('.di-canvas').getAttribute('data-scale'))).toBeGreaterThan(0)
  await expect(stage.frame.locator('[data-zoom]')).toHaveCount(1)

  // And back: the frame a short composition sized grows to the message again.
  const again = await openStage(page, harnessInspector(), {scenario: 'dependency-injection/empty', reuse: true})
  await again.measure('settle')
  await expect(again.frame.locator('[data-zoom]')).toHaveCount(0)
  const stageAgain = again.frame.locator('.di-scroll')
  await expect.poll(() => stageAgain.evaluate(element => element.scrollHeight - element.clientHeight)).toBeLessThanOrEqual(1)
})

/** The message is never scaled or zoomed: a narrow content-sized frame holds it, and zooming doesn't grow the frame. */
test('dependency-injection/empty: the message keeps its height in a narrow frame and when zoomed', async ({page}, info) => {
  test.skip(info.project.name !== 'chromium-mobile', 'A content-sized phone frame; one project runs it.')
  const stage = await openStage(page, harnessInspector(), {scenario: 'dependency-injection/empty', width: 300})
  await stage.measure('settle')
  const scroller = stage.frame.locator('.di-scroll')
  await expect.poll(() => scroller.evaluate(element => element.scrollHeight - element.clientHeight)).toBeLessThanOrEqual(1)
  const height = async () => (await stage.iframe.boundingBox())?.height
  const opened = await height()
  await stage.action('zoom-in')
  // A round trip through the renderer: the height it reports with the zoom has reached the host by its next paint.
  await stage.seek(1)
  await stage.measure('settle')
  expect(await height()).toBe(opened)
})
