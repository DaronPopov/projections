import {expect, expectScenarioToPass, openStage, scenarioKeys, test} from '@githubnext/projections-sdk/testing'

// One Inspector in fixtures mode per worker, serving this package's bundle (dist/) and scenarios.
test.use({projections: {fixtures: 'scenarios.json', renderers: '.'}})

for (const key of scenarioKeys('scenarios.json')) {
  test(`${key}: built-in renderer checks`, async ({page, inspector}) => {
    await expectScenarioToPass(page, inspector, key)
  })
}

test('real edits come first and a rename shared by many sites is one line', async ({page, inspector}) => {
  const stage = await openStage(page, inspector, {scenario: 'change-anatomy/one-of-everything', progress: 1})
  const batches = stage.frame.locator('[data-batch]')
  await expect(batches).toHaveCount(7)
  expect(await batches.evaluateAll(items => items.map(item => (item as HTMLElement).dataset.batch))).toEqual([
    'body',
    'added',
    'removed',
    'signature',
    'renamed',
    'moved',
    'renamed-moved',
  ])
  await expect(stage.frame.locator('[data-batch="renamed"] .anatomy-cluster')).toHaveCount(2)
})
