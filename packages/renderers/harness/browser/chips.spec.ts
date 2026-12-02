import {expect, test} from '@playwright/test'
import {openStage} from '@githubnext/projections-renderer-testing/playwright'
import {harnessInspector} from '@githubnext/projections-renderer-harness/playwright'

/**
 * `<Chips tabs>` reserves space under every line for status tabs: both the row gap and bottom padding are steps on the
 * space scale and at least as tall as a tab, so renderers using it pass the spacing check.
 */
test("a chip list's room for status tabs is on the space scale and holds a tab", async ({page}, info) => {
  test.skip(info.project.name !== 'chromium-desktop', 'Computed lengths are the same in every engine.')
  const stage = await openStage(page, harnessInspector(), {scenario: 'runtime-policy/deployment', progress: 1, comparisonMode: 'diff'})
  await stage.measure('settle')
  const room = await stage.frame.locator('.pk').evaluate(root => {
    const list = document.createElement('ul')
    list.className = 'pk-chips'
    list.setAttribute('data-tabs', '')
    list.innerHTML =
      '<li class="pk-chip-item"><span class="pk-chip"><span class="pk-chip-body"><span class="pk-chip-label pk-label">a</span></span></span></li>'
    const tab = document.createElement('div')
    tab.style.height = 'var(--pk-tab-height)'
    root.append(list, tab)
    const style = getComputedStyle(list)
    const space = Array.from({length: 8}, (_, index) => {
      const probe = document.createElement('div')
      probe.style.height = `var(--projections-space-${index + 1})`
      root.append(probe)
      return probe.getBoundingClientRect().height
    })
    return {
      rowGap: Number.parseFloat(style.rowGap),
      bottom: Number.parseFloat(style.paddingBottom),
      tab: tab.getBoundingClientRect().height,
      space,
    }
  })
  expect(room.space).toContain(room.rowGap)
  expect(room.space).toContain(room.bottom)
  expect(room.rowGap).toBeGreaterThan(room.tab)
  expect(room.bottom).toBeGreaterThanOrEqual(room.tab)
})
