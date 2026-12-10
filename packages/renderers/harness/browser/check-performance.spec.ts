import {rmSync} from 'node:fs'
import {dirname} from 'node:path'
import {expect, test, type Page} from '@playwright/test'
import {allChecks} from '@githubnext/projections-renderer-testing'
import {
  checkScenario,
  startInspector,
  type CheckId,
  type CheckResult,
  type FixturesInspector,
} from '@githubnext/projections-renderer-testing/playwright'
import {cli, inspectorArguments} from '../scripts/inspector.mjs'
import {largeScenarios} from './large.js'

/**
 * The built-in checks on documents the size real projects reach, within a time budget: a schema of 150 tables, an
 * architecture of 40 resources and a dependency graph of 170 packages (large.ts), each compared and alone. A check run
 * once spent most of its time on work it repeated (every presentation rendered and read again for each check that
 * asked for it, a selection pulse waited out for every item selected) and on renderer layout that grew with the square
 * of the document, so a large schema outran `projections check`'s 120 s. A run that slows back down past its budget
 * fails here.
 *
 * On a workstation the runs take about 68 s (schema), 38 s (architecture) and 41 s (dependencies), where they took
 * 122 s, 67 s and 70 s; the budgets sit between. A CI runner, alone, takes about 216 s, 66 s and 76 s: the database
 * renderer's checks are bound by the CPU, about 3.2 times slower there, the graph's about 1.8 times. CI's budgets sit
 * the same way, about a third above those, below what the old times would take there (390 s, 120 s and 130 s).
 *
 * Timed runs must have the machine to themselves: sharing a four-core runner with three other workers once stretched
 * the schema's 68 s to 495 s. So they run in a project of their own (`performance`), one at a time, which CI gives a
 * job of its own: npm run test:browser -- --project=performance.
 */
// One at a time, so the runs don't slow each other down.
test.describe.configure({mode: 'default'})

// Each named for its renderer first, so CI's plan runs it with that renderer's tests (`rendererGrep`): a workstation's
// budget, and CI's.
const budgets = [
  {renderer: 'database', name: 'schema', budgetMs: 95_000, ciMs: 290_000},
  {renderer: 'graph', name: 'architecture', budgetMs: 50_000, ciMs: 90_000},
  {renderer: 'graph', name: 'dependencies', budgetMs: 55_000, ciMs: 100_000},
]

/**
 * What the checks find in the large documents, as the renderers draw them on main. A run must find exactly these, so one
 * that fails early (a load or measurement that throws fails its check at once) can't pass as a fast one. A listed check
 * must still fail, so fixing the renderer means removing its entry here.
 */
/** Why the large architecture alone fails `link-craft`: a card right under its boundary's heading (see checks.spec.ts). */
const headingOverCard =
  "A card stands right under its module's heading, with too little of its top beside the heading for the two arrowheads into it, so those routes cross the heading."

/** Why the large schemas fail `extraction-status`, until the database renderer drops its status cells outside a comparison. */
const databaseStatusRoom =
  "The database renderer's absolute layout measures a status glyph cell into every column row, and a status cell into each table's name bar, in an extraction too (see checks.spec.ts)."

const knownIssues: Record<string, Partial<Record<CheckId, string>>> = {
  'large/architecture-now': {'link-craft': headingOverCard},
  'large/schema': {
    'highlight-scope': 'After step 1 of 8, the foreign key FK_Table004_Table002 is emphasized, though step 4 is the one that changes it.',
    'extraction-status': databaseStatusRoom,
  },
  'large/schema-now': {'extraction-status': databaseStatusRoom},
}

let inspector: FixturesInspector | undefined
let scenarios: string | undefined
test.beforeAll(async () => {
  scenarios = largeScenarios()
  inspector = await startInspector({cli, fixtures: [scenarios], renderers: inspectorArguments().bundles})
})
test.afterAll(async () => {
  await inspector?.close()
  if (scenarios) rmSync(dirname(scenarios), {recursive: true, force: true})
})

/** Every check on the scenarios `keys`, with how long they took together. */
async function timedChecks(page: Page, keys: readonly string[]): Promise<{elapsed: number; results: [string, CheckResult[]][]}> {
  if (!inspector) throw new Error('The large scenarios are not served')
  const started = Date.now()
  const results: [string, CheckResult[]][] = []
  for (const key of keys) results.push([key, await checkScenario(page, inspector, key)])
  return {elapsed: Date.now() - started, results}
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`

for (const budget of budgets) {
  const {renderer, name} = budget
  const limit = process.env.CI ? budget.ciMs : budget.budgetMs
  test(`${renderer}: a large ${name}: the checks finish within ${limit / 1000} s`, async ({page}, info) => {
    test.setTimeout(2 * limit)
    let frames = 0
    page.on('frameattached', () => frames++)
    const large = await timedChecks(page, [`large/${name}`, `large/${name}-now`])
    const slowest = large.results
      .flatMap(([, found]) => found)
      .toSorted((a, b) => b.durationMs - a.durationMs)
      .slice(0, 5)
      .map(result => `${result.id} ${seconds(result.durationMs)}`)
      .join(', ')
    const timing = `large ${name}: ${seconds(large.elapsed)} of ${seconds(limit)} (${process.env.CI ? 'CI' : 'a workstation'}'s budget); ${frames} renderer frames; slowest: ${slowest}`
    info.annotations.push({type: 'timing', description: timing})
    // In the output of every run, before anything is asserted, so CI's logs record how long each took, passing or not.
    console.log(timing)
    for (const [key, found] of large.results) {
      expect(
        found.map(result => result.id),
        `${key}: every check ran`,
      ).toEqual(allChecks)
      const known = knownIssues[key] ?? {}
      expect(
        found.filter(result => result.status === 'fail' && !known[result.id]).map(result => `${result.title}: ${result.details[0] ?? ''}`),
        `${key}: the checks find only the known issues`,
      ).toEqual([])
      expect(
        Object.keys(known).filter(id => !found.some(result => result.id === id && result.status === 'fail')),
        `${key}: known issues that no longer fail; remove them`,
      ).toEqual([])
    }
    expect(large.elapsed, `The checks took ${timing}`).toBeLessThan(limit)
  })
}
