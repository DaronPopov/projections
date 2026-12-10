import {expect, test} from '@playwright/test'
import {openStage} from '@githubnext/projections-renderer-testing/playwright'
import {harnessInspector} from '@githubnext/projections-renderer-harness/playwright'

const pricing = 'service:Shop:Shop.IPricingService:unkeyed'

test('the Layout setting switches the composition to lifetime bands and back, and the bands select like the cards they hold', async ({
  page,
}) => {
  // The captive-DbContext scenario (real dotnet-di extractions), which opens in the composition.
  const renderer = await openStage(page, harnessInspector(), {scenario: 'dependency-injection/captive-introduced', progress: 1})
  const {frame} = renderer
  // The composition is the default: no bands, no captive mark, no captive fact.
  await expect(frame.locator('.di-card').first()).toBeVisible()
  await expect(frame.locator('[data-layout="lifetimes"], .di-band, .di-captive-mark')).toHaveCount(0)
  expect(((await renderer.state()).summary ?? []).some(item => item.type === 'fact' && item.id === 'captive')).toBe(false)

  await renderer.setOptions({layout: 'lifetimes'})
  await expect(frame.locator('.di-view[data-layout="lifetimes"]')).toBeVisible()
  await expect(frame.locator('.di-band-name')).toHaveText(['Singleton', 'Scoped', 'Transient'])
  // The captive dependency is the one marked arrow, and says why to assistive technology.
  await expect(frame.locator('.di-captive-mark')).toHaveCount(1)
  await expect(frame.locator(`.graph-link[data-from-id="${pricing}"] .edge-hit`)).toHaveAttribute(
    'aria-label',
    /captive: the singleton PricingService/u,
  )
  await expect
    .poll(async () => ((await renderer.state()).summary ?? []).find(item => item.type === 'fact' && item.id === 'captive'))
    .toMatchObject({count: 1, added: 1})
  await expect
    .poll(async () => (await renderer.state()).legend?.items.map(item => item.label))
    .toContain('Captive: a singleton holds a scoped service')

  // A card part selects its entity, and the host's selection rings the card, as in the composition.
  await frame.locator(`.di-card[data-unit-id="${pricing}"] .di-zone-registration`).click()
  await expect.poll(async () => (await renderer.state()).selection).toBe(`${pricing}:registration:0`)
  await renderer.select(null)
  await renderer.select(pricing)
  await expect(frame.locator(`.di-card[data-unit-id="${pricing}"]`)).toHaveAttribute('data-projections-ring-selected', /.*/u)

  await renderer.setOptions({layout: 'composition'})
  await expect(frame.locator('.di-band')).toHaveCount(0)
  await expect(frame.locator('.di-card').first()).toBeVisible()
})
