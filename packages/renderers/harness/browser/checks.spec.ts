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

/**
 * Why the dependency-injection scenarios of real `dotnet-di` extractions fail `diff-changes`: an implementation is an
 * entity of its own there, so swapping one removes an implementation and adds another, and the diff card draws only
 * the implementation its registration now names, with no alias for the one it replaced.
 */
const diImplementationSwap =
  'The diff card draws only the implementation its registration now names: the implementation it replaced (a .NET extraction gives each its own entity) has no element or alias of its own.'

/**
 * Why they fail `nested-accents`: a card that gained a registration (or an implementation) tints that part added,
 * and the lifetime or implementation it shows changed beneath it, struck through in the removed hue and new in the added.
 */
const diPartUnderChange =
  "A diff card tints a part that arrived (a registration, an implementation) in the added hue and draws the lifetime or implementation it changed inside it, struck through and new: the card holds changes, but the arriving part's tint isn't drained."

/**
 * Why the lifetime bands fail `pane-marks`: they draw a captive dependency (a singleton holding a scoped service) in
 * the removed hue in every pane, as a fault of the revision that has it rather than a change (src/captive.ts in the
 * dependency-injection renderer), so the After pane's check reads it as marked removed.
 */
const diCaptiveHue =
  "The lifetime bands draw a captive dependency in the removed hue in every pane, a fault of its revision rather than a change: the After pane's check reads that arrow as marked removed."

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
  'dependency-injection/captive-introduced': {'diff-changes': diImplementationSwap, 'nested-accents': diPartUnderChange},
  'dependency-injection/captive-fixed': {'diff-changes': diImplementationSwap, 'nested-accents': diPartUnderChange},
  'dependency-injection/several-registrations': {
    'diff-changes':
      'A stacked card draws the registration the container resolves: an earlier registration that arrived, and its implementation, have no element or alias of their own.',
    'nested-accents': diPartUnderChange,
    'pane-marks':
      "In the After pane a stacked card that gained registrations bands its status modified but keeps its edge neutral, as its registrations' changes are drawn as the card's parts.",
  },
  'dependency-injection/large-shop': {'diff-changes': diImplementationSwap, 'nested-accents': diPartUnderChange},
  'dependency-injection/captive-introduced-bands': {
    'diff-changes': diImplementationSwap,
    'nested-accents': diPartUnderChange,
    'pane-marks': diCaptiveHue,
  },
  'dependency-injection/large-shop-bands': {
    'diff-changes': diImplementationSwap,
    'nested-accents': diPartUnderChange,
    'pane-marks': diCaptiveHue,
  },
  'dependency-injection/empty': {
    'opens-fitted':
      'With no registrations the view draws its empty-state message, not a canvas, and at phone width opens that message zoomed past the text floor.',
  },
  ...Object.fromEntries(databaseScenarios.map(key => [key, {'extraction-status': databaseStatusRoom}])),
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
