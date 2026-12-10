import {expect, test, type FrameLocator} from '@playwright/test'
import {openStage} from '@githubnext/projections-renderer-testing/playwright'
import type {Extraction} from '@githubnext/projections-schemas'
import {harnessInspector, openRenderer} from '@githubnext/projections-renderer-harness/playwright'
import {scenarios} from './scenarios.js'

/**
 * The kit's value transition rule (`transitionOnOneLine`): a card's changed detail, `old → new`, is one unit. Beside its
 * kind or on a line of its own, its old value, its arrow and its new value share a line, never broken at the arrow. Every
 * graph scenario's diff, with its summaries folded and with every package shown, on a phone and on a desktop.
 */
const graph = scenarios.filter(({directory}) => directory === 'graph').map(({key}) => key)
const presentations = [
  {width: 390, options: {}},
  {width: 1100, options: {}},
  {width: 390, options: {transitive: true}},
  {width: 1100, options: {transitive: true}},
]

/** Each drawn transition whose old value, arrow and new value don't share a line, by its card. */
function splitTransitions(frame: FrameLocator): Promise<string[]> {
  return frame.locator('body').evaluate(() => {
    const middle = (element: Element) => {
      const box = element.getBoundingClientRect()
      return {top: box.top, bottom: box.bottom}
    }
    const overlaps = (a: {top: number; bottom: number}, b: {top: number; bottom: number}) =>
      Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2
    const split: string[] = []
    for (const card of document.querySelectorAll('[data-entity-id], [data-graph-synthetic]')) {
      for (const arrow of card.querySelectorAll('text.node-detail .pk-svg-arrow')) {
        const spans = [...card.querySelectorAll('text.node-detail tspan')]
        const at = spans.indexOf(arrow)
        const was = spans.slice(0, at).findLast(span => span.classList.contains('pk-svg-was'))
        const now = spans.slice(at + 1).find(span => span.classList.contains('pk-svg-now'))
        const name = card.getAttribute('data-entity-id') ?? card.getAttribute('data-graph-synthetic')
        if (!was || !now || !overlaps(middle(was), middle(arrow)) || !overlaps(middle(arrow), middle(now))) {
          split.push(`${name}: ${was?.textContent ?? '?'} / ${arrow.textContent}${now?.textContent ?? '?'}`)
        }
      }
    }
    return split
  })
}

for (const key of graph) {
  test(`${key}: each changed detail is on one line, never broken at its arrow`, async ({page}, info) => {
    test.skip(info.project.name !== 'chromium-desktop', 'Layout of card text, once.')
    const found: string[] = []
    for (const {width, options} of presentations) {
      const opened = await openStage(page, harnessInspector(), {
        scenario: key,
        width,
        height: 700,
        comparisonMode: 'diff',
        progress: 1,
        options,
      })
      await opened.measure('settle')
      for (const split of await splitTransitions(opened.frame)) found.push(`at ${width}px ${JSON.stringify(options)}: ${split}`)
    }
    expect(found).toEqual([])
  })
}

test('a NuGet package that counts a dependent sets its version change on one line', async ({page}) => {
  // Microsoft.Extensions.DependencyInjection.Abstractions reads `Package · +1 dependent` beside `8.0.2 → 9.0.0`: Options,
  // which uses it, is folded into Logging's summary card, so the card counts it. A dependent drawn as a card isn't
  // counted, so every package shown would leave the kind line without its note.
  const revision = (version: string): Extraction => {
    const library = (name: string, at = '9.0.0') => ({
      id: `nuget-library:${name}`,
      kind: 'package',
      label: `Microsoft.Extensions.${name}`,
      data: {version: at},
    })
    const uses = (from: string, to: string) => ({id: `${from}>${to}`, kind: 'depends-on', from, to})
    const project = {id: 'nuget-project:Workbench.Storage', kind: 'project', label: 'Workbench.Storage'}
    const [abstractions, logging, options] = [library('DependencyInjection.Abstractions', version), library('Logging'), library('Options')]
    return {
      protocolVersion: 0,
      schema: 'graph/v0',
      entities: [project, abstractions, logging, options],
      relationships: [
        uses(project.id, abstractions.id),
        uses(project.id, logging.id),
        uses(logging.id, options.id),
        uses(options.id, abstractions.id),
      ],
    }
  }
  for (const width of [588, 1100]) {
    const renderer = await openRenderer(page, {
      renderer: 'dependencies',
      before: revision('8.0.2'),
      after: revision('9.0.0'),
      comparisonMode: 'diff',
      progress: 1,
      width,
      height: 700,
    })
    await renderer.measure('settle')
    const card = renderer.frame.locator('[data-entity-id="nuget-library:DependencyInjection.Abstractions"]')
    await expect(card.locator('[data-projections-kind-note]')).toHaveText('+1 dependent')
    await expect(card.locator('text.node-detail .pk-svg-arrow')).toHaveCount(1)
    expect(await splitTransitions(renderer.frame), `at ${width}px`).toEqual([])
  }
})
