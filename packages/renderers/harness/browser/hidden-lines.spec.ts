import {expect, test} from '@playwright/test'
import {openStage, type HiddenLine} from '@githubnext/projections-renderer-testing/playwright'
import {harnessInspector} from '@githubnext/projections-renderer-harness/playwright'
import {scenarios} from './scenarios.js'

/**
 * No line hides another drawn differently: two relationships drawn in different colors (a removed one and an added
 * one, a change and a plain one) never run along one another, where the one painted last hides the other and the
 * other reads as a stub where it leaves (the `lines` probe). Routes leaving a card drawn differently leave from ports
 * of their own, and their runs take tracks of their own. Checked in the diff and after each step of the animation.
 */

/** Scenarios whose gaps can't hold a track for every way their lines are drawn, and why. */
const crowded = new Map([
  // Dozens of runs between two layers, more than the layer gap can grow to fit: runs of every color are squeezed together.
  ['graph/module-graph-layered', 'its gaps hold more runs than the layer gap can grow to fit'],
  ['graph/module-graph-wide', 'its gaps hold more runs than the layer gap can grow to fit'],
  ['graph/npm-express-5', 'its gaps hold more runs than the layer gap can grow to fit'],
  // A dependency-injection row's gap is fixed; a card whose arrows it can't hold apart keeps one trunk.
  ['dependency-injection/spring-orders', "the order service's row gap can't hold its arrows' tracks apart"],
  ['dependency-injection/large-shop', "its row gaps can't hold the arrows of seven feature modules on tracks apart"],
  // The layered layout's depths stop at a cycle, so what the cycle reaches shares the entry point's row.
  ['dependency-injection/cycle', "what its cycle reaches shares the entry point's row, and their arrows run back up through one gap"],
])

for (const {key} of scenarios) {
  test(`${key}: no line is drawn over another drawn differently`, async ({page}, info) => {
    test.skip(info.project.name !== 'chromium-desktop', 'Routes are laid out the same in every engine.')
    test.skip(crowded.has(key), `Crowded: ${crowded.get(key)}.`)
    test.slow()
    const found: string[] = []
    const take = async (stage: Awaited<ReturnType<typeof openStage>>, where: string) => {
      await stage.measure('settle')
      for (const {line, other, length} of await stage.measure<HiddenLine[]>('lines')) {
        found.push(`${where}: ${line} and ${other}, ${length}px`)
      }
    }
    const diff = await openStage(page, harnessInspector(), {scenario: key, progress: 1, comparisonMode: 'diff', highlighting: 1})
    await diff.measure('settle')
    const comparing = (await diff.state()).comparisonMode !== undefined
    await take(diff, comparing ? 'In the diff' : 'The extraction')
    if (comparing) {
      const animation = await openStage(page, harnessInspector(), {scenario: key, progress: 0, comparisonMode: 'animated', highlighting: 1})
      await animation.measure('settle')
      const ends = (await animation.state()).steps.filter(end => end > 0 && end < 1)
      for (const progress of ends.length ? ends : [0.5]) {
        await animation.seek(progress, {highlighting: 1})
        await take(animation, `At progress ${Math.round(progress * 1000) / 1000}`)
      }
    }
    expect(found).toEqual([])
  })
}

test('the lines probe finds a line drawn over another of a different color, and none over one of its own', async ({page}, info) => {
  test.skip(info.project.name !== 'chromium-desktop', 'The probe reads computed paint, the same in every engine.')
  const stage = await openStage(page, harnessInspector(), {
    scenario: 'graph/service-platform',
    progress: 1,
    comparisonMode: 'diff',
    highlighting: 1,
  })
  await stage.measure('settle')
  expect(await stage.measure<HiddenLine[]>('lines')).toEqual([])
  // A copy of a plain relationship's line, as another relationship drawn on its course: in its color, then in another.
  const copy = (name: string, stroke?: string) =>
    stage.frame
      .locator('g.graph-link:not([data-change]) path[data-projections-edge="line"]')
      .first()
      .evaluate(
        (line, [id, color]) => {
          const group = document.createElementNS('http://www.w3.org/2000/svg', 'g')
          group.setAttribute('data-entity-id', id)
          const drawn = line.cloneNode()
          if (color !== undefined && drawn instanceof SVGElement) drawn.style.stroke = color
          group.append(drawn)
          line.parentElement?.parentElement?.append(group)
        },
        [name, stroke] as const,
      )
  await copy('alike')
  expect(await stage.measure<HiddenLine[]>('lines')).toEqual([])
  await copy('removed', 'rgb(209, 36, 47)')
  const found = (await stage.measure<HiddenLine[]>('lines')).map(({line, other}) => [line, other].join(' and '))
  expect(found.length).toBeGreaterThan(0)
  expect(found.every(pair => pair.includes('[data-entity-id="removed"]'))).toBe(true)
  // A rewired relationship's old route over its new one: one entity, two drawn parts, two colors.
  await stage.frame
    .locator('g.graph-link:not([data-change]) path[data-projections-edge="line"]')
    .nth(1)
    .evaluate(line => {
      const owner = line.closest('[data-entity-id]')
      const group = document.createElementNS('http://www.w3.org/2000/svg', 'g')
      group.setAttribute('data-entity-id', owner?.getAttribute('data-entity-id') ?? '')
      group.setAttribute('data-edge-key', 'rewired:before')
      const drawn = line.cloneNode()
      if (drawn instanceof SVGElement) drawn.style.stroke = 'rgb(209, 36, 47)'
      group.append(drawn)
      line.parentElement?.parentElement?.append(group)
    })
  const rewired = (await stage.measure<HiddenLine[]>('lines')).map(({line, other}) => [line, other].join(' and '))
  expect(rewired.some(pair => pair.includes('rewired:before'))).toBe(true)
})
