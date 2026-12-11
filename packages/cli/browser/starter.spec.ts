import {expect, expectScenarioToPass, openStage, scenarioKeys, test} from '@githubnext/projections-renderer-testing/playwright'
import {join} from 'node:path'
import {renderer} from './starter.js'

// The built bundle (dist/), as viewers load it.
test.use({projections: {fixtures: renderer, renderers: join(renderer, 'dist')}})

for (const key of scenarioKeys(renderer)) {
  test(`starter renderer ${key}: built-in renderer checks`, async ({page, inspector}) => {
    await expectScenarioToPass(page, inspector, key)
  })
}

test('the starter renderer states change status in words, only while changes are highlighted', async ({page, inspector}) => {
  const stage = await openStage(page, inspector, {scenario: 'renderer/split', progress: 0})
  const payments = stage.frame.locator('[data-entity-id="service:payments"] [data-change-footer]')
  await expect(payments).toHaveText('')
  await stage.seek(0.9)
  await expect(payments).toContainText('Added')
  await stage.seek(1)
  await expect(payments).toHaveText('')
})

test("the starter renderer keeps a data field named label apart from the card's title", async ({page, inspector}) => {
  const stage = await openStage(page, inspector, {scenario: 'renderer/labels', comparisonMode: 'diff'})
  const card = (id: string) => stage.frame.locator(`[data-entity-id="${id}"]`)
  // Its `data.label` changed; its title didn't.
  await expect(card('action:save').locator('.pk-field .pk-value-change')).toHaveText(/Save file.*Save as/u)
  await expect(card('action:save').locator('.pk-value-change')).toHaveCount(1)
  // Renamed; its `data.label` stayed.
  await expect(card('action:store').locator('.pk-value-change')).toHaveText(/Store.*Persist/u)
  await expect(card('action:store').locator('.pk-field .pk-value-change')).toHaveCount(0)
  await expect(card('action:store').locator('.pk-field').filter({hasText: 'label'})).toContainText('Keep')
})

test('the starter renderer shows the members a list field gained and lost, not the two lists whole', async ({page, inspector}) => {
  const stage = await openStage(page, inspector, {scenario: 'renderer/split', comparisonMode: 'diff'})
  const topics = stage.frame
    .locator('[data-entity-id="service:checkout"] .pk-field')
    .filter({hasText: 'topics'})
    .locator('.pk-value-change')
  await expect(topics).toHaveAttribute('data-members', '')
  await expect(topics.locator('del')).toHaveText(['removed −billing'])
  await expect(topics.locator('ins')).toHaveText(['added +payments'])
  await expect(topics).not.toContainText('orders')
})

test('the starter renderer lays out only what the Changes scope shows', async ({page, inspector}) => {
  // The split's changes, without the unchanged Orders service and the call to it.
  const changes = [
    'service:checkout',
    'service:billing',
    'service:payments',
    'job:fraud',
    'calls:checkout->billing',
    'calls:checkout->payments',
    'calls:payments->fraud',
  ]
  const stage = await openStage(page, inspector, {
    scenario: 'renderer/split',
    comparisonMode: 'diff',
    filter: {query: '', changesOnly: true, ids: null, scope: changes},
  })
  const card = (id: string) => stage.frame.locator(`[data-entity-id="${id}"]`)
  await expect(card('service:payments')).toBeVisible()
  await expect(card('service:orders')).toHaveCount(0)
  await stage.filter({query: '', changesOnly: false, ids: null, scope: null})
  await expect(card('service:orders')).toBeVisible()
})

test('the starter renderer folds a run of unchanged cards into a band in All, which opens in place', async ({page, inspector}) => {
  const stage = await openStage(page, inspector, {
    scenario: 'renderer/catalog',
    comparisonMode: 'diff',
    filter: {query: '', changesOnly: false, ids: null, scope: null},
  })
  const band = stage.frame.locator('.pk-grid-band')
  await expect(band).toHaveCount(1)
  await expect(band).toHaveText(/14 unchanged services/u)
  await expect(stage.frame.locator('[data-entity-id="service:search"]')).toBeHidden()
  await expect(stage.frame.locator('[data-entity-id="service:wallet"]')).toBeVisible()
  // The host's selection of a folded service finds the band.
  await stage.select('service:search')
  await expect(band).toHaveAttribute('data-projections-ring-selected', /.*/u)
  await stage.select(null)
  await band.getByRole('button').click()
  await expect(stage.frame.locator('[data-entity-id="service:search"]')).toBeVisible()
  await expect(band).toHaveText(/Hide 14 unchanged services/u)
  // The Changes scope shows only the changes and their context: nothing to fold.
  await stage.filter({query: '', changesOnly: true, ids: null, scope: ['service:accounts', 'service:wallet', 'calls:accounts->wallet']})
  await expect(stage.frame.locator('.pk-grid-band')).toHaveCount(0)
  await expect(stage.frame.locator('[data-entity-id="service:wallet"]')).toBeVisible()
})
