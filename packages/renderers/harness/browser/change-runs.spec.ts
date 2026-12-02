import {expect, test} from '@playwright/test'
import {openStage} from '@githubnext/projections-renderer-testing/playwright'
import {harnessInspector} from '@githubnext/projections-renderer-harness/playwright'
import {changeEdges} from '../../kit/browser/invariants/runs.js'
import {scenarios} from './scenarios.js'

/**
 * Changed rows meet as one run: in every built-in renderer's diff, no two neighbouring changed rows each draw an edge
 * on the line between them, and a changed row that spans its card reaches the card's sides (see `changeEdges`).
 */
test('changed rows share one edge and reach their card in every diff', async ({page}) => {
  test.slow()
  const inspector = harnessInspector()
  const issues: string[] = []
  for (const {key} of scenarios) {
    const diff = await openStage(page, inspector, {scenario: key, comparisonMode: 'diff'})
    if ((await diff.state()).comparisonMode !== 'diff') continue
    await diff.measure('settle')
    for (const issue of await diff.frame.locator('.pk').evaluate(changeEdges)) issues.push(`${key}: ${issue}`)
  }
  expect(issues).toEqual([])
})
