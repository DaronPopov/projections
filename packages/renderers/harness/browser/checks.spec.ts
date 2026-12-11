import {devices, expect, test} from '@playwright/test'
import {allChecks} from '@githubnext/projections-renderer-testing'
import {checkScenario, type CheckId} from '@githubnext/projections-renderer-testing/playwright'
import {harnessInspector} from '@githubnext/projections-renderer-harness/playwright'
import {everyScenario, stress} from './scenarios.js'

/** Why the graph canvas's compound scenarios fail `link-craft`, until its router keeps to boundaries. */
const canvasBoundaries =
  "The graph canvas routes relationships round cards, not yet round its compound boundaries: some run along a boundary's outline, over its heading or through a boundary that holds neither end. routeBoxEdge keeps to boundaries; the canvas's router doesn't use them yet."

/** Why every database scenario fails `extraction-status`, until its layout drops the status cells outside a comparison. */
const databaseStatusRoom =
  "The database renderer's absolute layout measures a status glyph cell into every column row, and a status cell into each table's name bar, in an extraction too: dropping them there changes the widths its layout engine measures and shares, a change of its own."

/** Every database scenario: each presents an extraction with that room (`databaseStatusRoom`). */
const databaseScenarios = everyScenario.filter(({directory}) => directory === 'database').map(({key}) => key)

/**
 * Known failures of the built-in checks, each with its cause. A listed check
 * must still fail, so fixing the renderer means removing its entry here.
 */
const knownIssues: Record<string, Partial<Record<CheckId, string>>> = {
  'graph/bicep-private-endpoint': {'link-craft': canvasBoundaries},
  'graph/boundary-transports': {'link-craft': canvasBoundaries},
  'graph/module-architecture-now': {'link-craft': canvasBoundaries},
  'graph/openrewrite-junit5-migration': {'link-craft': canvasBoundaries},
  'graph/terraform-database-replacement': {'link-craft': canvasBoundaries},
  'graph/terraform-modules-nat-per-az': {'link-craft': canvasBoundaries},
  'graph/terraform-plan-snapshot': {'link-craft': canvasBoundaries},
  'graph/npm-mass-removal': {
    'neutral-endpoints':
      'Cards share one width from both revisions, so at After @rspack/plugin-react-refresh wraps its name at a different dot than After alone draws it.',
  },
  'dependency-injection/wide': {
    'neutral-endpoints':
      "A card's service name is truncated to leave room for its lifetime pill as wide as either revision draws it: ArchiveTaskHandler's lifetime changes from Scoped to Transient, so at Before its IRequestHandler<ArchiveTaskCommand> is cut shorter than Before alone cuts it. (Its wrapped layer's arrows may also share runs, which the renderer's routing test lists.)",
  },
  ...Object.fromEntries(databaseScenarios.map(key => [key, {'extraction-status': databaseStatusRoom}])),
  'dependency-injection/forwarded-headers': {
    // Extractors number a service's registrations by position: inserting ProxyHeadersStartupFilter shifts
    // ForwardedHeadersStartupFilter from registration:1 to registration:2, which the default comparator pairs by ID, as
    // a modified registration:1 (a new implementation) and an added registration:2. The card matches registrations by
    // implementation (decision 2026-12-08-di-multiple-registrations), so it shows one added row and the shifted one
    // unchanged, as they are, and these checks, which take the comparison's pairing, see registration:2 unmarked.
    'diff-changes':
      'registration:2, shifted by position, is drawn unchanged, as it is: the comparison pairs registrations by positional ID.',
    'status-text': 'registration:2, shifted by position, states no status: the comparison pairs registrations by positional ID.',
    'changes-shown':
      "registration:1's implementation change is the shift: its row shows ProxyHeadersStartupFilter added, as the card matches registrations by implementation.",
    'neutral-endpoints':
      'A card that lists registrations in either revision lists them in both, room kept for every row, so it never changes form or size while scrubbing: at Before, IConfigureOptions<ForwardedHeadersOptions> lists its one registration where Before alone draws a one-registration card.',
  },
  'database/prisma-licensing': {
    'neutral-endpoints':
      'Every stage shares one card width, from the ranks of all of them: the arriving Refund table adds a rank, so at Before the cards are narrower than Before alone draws them and User.currentLicenseId wraps.',
    'extraction-status': databaseStatusRoom,
  },
}

/**
 * The Inspector's built-in checks (neutral endpoints, still holds, per-step
 * highlighting scope, affordances, a host-drawn legend, no overflow at phone, gallery and desktop widths,
 * the selection round trip, and colors, type and spacing from the theme) for every
 * built-in renderer scenario, the `stress` ones included. They size their own frames, so each scenario's run
 * is once, in desktop Chromium. They are the suite's longest tests, so each
 * scenario's checks are split into parts, and the parts are spread over the
 * first three projects, which CI shards separately, so that no one project's
 * jobs take them all: all of graph/terraform-modules-nat-per-az's checks in one
 * test took three minutes on a workstation and outgrew `test.slow()`'s six minutes
 * on CI's Linux runners. A `stress` scenario, whose every layout takes seconds, is split
 * into twice as many parts.
 */
test.use({...devices['Desktop Chrome']})
// Chromium, even in the WebKit project: no retry for WebKit's Wasm tier-up bug (webkit-wasm in the testing package).
test.describe.configure({retries: 0})
const projects = ['chromium-desktop', 'webkit-desktop', 'chromium-mobile']
const parts = 4
/** Every `count`th check of the catalog, from `part`, so the slowest checks fall in different parts. */
const checksOf = (part: number, count: number) => allChecks.filter((_, index) => index % count === part)

for (const [index, {key}] of everyScenario.entries()) {
  const count = stress.has(key) ? 2 * parts : parts
  for (let part = 0; part < count; part++) {
    test(`${key}: built-in renderer checks pass (part ${part + 1} of ${count})`, async ({page}, info) => {
      test.skip(info.project.name !== projects[(index * parts + part) % projects.length], 'Each check runs once, in desktop Chromium.')
      test.slow()
      const checks = checksOf(part, count)
      const known = Object.fromEntries(Object.entries(knownIssues[key] ?? {}).filter(([id]) => checks.some(check => check === id)))
      const results = await checkScenario(page, harnessInspector(), key, {checks})
      const failures = results.filter(result => result.status === 'fail')
      expect(
        failures.filter(result => !known[result.id]).flatMap(result => result.details.map(detail => `${result.title}: ${detail}`)),
      ).toEqual([])
      expect(
        Object.keys(known).filter(id => !failures.some(result => result.id === id)),
        'known issues that no longer fail; remove them',
      ).toEqual([])
    })
  }
}
