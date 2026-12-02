import {expect, test} from '@playwright/test'
import {openStage} from '@githubnext/projections-renderer-testing/playwright'
import type {UnremovedDash} from '@githubnext/projections-renderer-testing'
import {harnessInspector} from '@githubnext/projections-renderer-harness/playwright'

/**
 * Dashes mean removed: the `dashes` probe finds a dashed stroke or border on anything not marked removed, and leaves
 * dotted lines (dashes of 2px or less), removed items (`data-change="removed"`, a `removed` class) and the removed hue
 * alone.
 */
test('the dashes probe finds dashed lines and edges not marked removed, and only those', async ({page}, info) => {
  test.skip(info.project.name !== 'chromium-desktop', 'One engine shows the probe works; the checks run in every one.')
  const stage = await openStage(page, harnessInspector(), {
    scenario: 'graph/terraform-database-replacement',
    progress: 1,
    comparisonMode: 'diff',
  })
  await stage.measure('settle')
  expect(await stage.measure<UnremovedDash[]>('dashes')).toEqual([])
  await stage.frame.locator('body').evaluate(body => {
    const fixture = document.createElement('div')
    const box = (name: string, style: string, attributes = '') =>
      `<div class="${name}" ${attributes} style="width:40px;height:20px;margin:4px;${style}"></div>`
    fixture.innerHTML = `
      ${box('dash-border', 'border:1px dashed #888')}
      ${box('dot-border', 'border:1px dotted #888')}
      ${box('dash-removed', 'border:1px dashed #888', 'data-change="removed"')}
      ${box('dash-red', 'border:1px dashed var(--projections-color-removed)')}
      <div class="removed"><div class="dash-in-removed" style="width:40px;height:20px;border:1px dashed #888"></div></div>
      <svg width="200" height="40">
        <line class="dash-line" x1="0" y1="10" x2="200" y2="10" stroke="#888" stroke-dasharray="4 4" />
        <line class="dot-line" x1="0" y1="20" x2="200" y2="20" stroke="#888" stroke-dasharray="1.5 3" />
        <line class="dash-odd" x1="0" y1="30" x2="200" y2="30" stroke="#888" stroke-dasharray="1 2 5" />
      </svg>
      <svg width="200" height="200" viewBox="0 0 200 200">
        <line class="dash-percent" x1="0" y1="10" x2="200" y2="10" stroke="#888" stroke-dasharray="2% 2%" />
        <g class="focused-unit" data-projections-unit="" tabindex="0">
          <rect data-projections-edge="" x="10" y="100" width="100" height="50" fill="none" stroke="#888" stroke-dasharray="12 4" />
        </g>
      </svg>
      <svg width="200" height="40" viewBox="0 0 100 20">
        <line class="dot-scaled-up" x1="0" y1="10" x2="100" y2="10" stroke="#888" stroke-dasharray="1.5 3" />
        <line class="dot-non-scaling" x1="0" y1="15" x2="100" y2="15" stroke="#888" stroke-dasharray="1.5 3" vector-effect="non-scaling-stroke" />
      </svg>
      <svg width="100" height="100" style="transform: scale(2); transform-origin: 0 0">
        <line class="dot-percent-transformed" x1="0" y1="10" x2="100" y2="10" stroke="#888" stroke-dasharray="1% 1%" />
      </svg>
      <svg width="200" height="40">
        <line class="dot-stretched" x1="0" y1="10" x2="50" y2="10" stroke="#888" stroke-dasharray="1.5 3" transform="scale(4 0.25)" />
        <path class="dot-calibrated" d="M0 30 H200" stroke="#888" stroke-dasharray="1.5 3" pathLength="20" />
      </svg>
      <svg width="100" height="100" viewBox="0 0 1000 1000">
        <line class="dash-scaled-down" x1="0" y1="10" x2="1000" y2="10" stroke="#888" stroke-width="10" stroke-dasharray="15 15" />
      </svg>
      <style>.pseudo-hidden::after { content: ''; display: block; height: 4px; border: 1px dashed #888; visibility: hidden }</style>
      <div class="pseudo-hidden"></div>
      <style>.pseudo-shown::after { content: ''; position: absolute; width: 40px; height: 4px; border: 1px dashed #888 }</style>
      <div class="pseudo-shown"></div>`
    fixture.style.cssText = 'position:absolute;top:0;left:0;z-index:10;background:#fff'
    body.append(fixture)
    // A unit with keyboard focus, its edge drawn dashed as the SDK's focus ring draws it.
    // `focusVisible` isn't in every TypeScript DOM library yet.
    const visibly: FocusOptions & {focusVisible: boolean} = {focusVisible: true}
    fixture.querySelector<SVGGElement>('.focused-unit')?.focus(visibly)
  })
  const found = (await stage.measure<UnremovedDash[]>('dashes')).map(dash => `${dash.element} ${dash.property}`)
  expect(found.toSorted()).toEqual(
    [
      ...['top', 'right', 'bottom', 'left'].map(side => `div.dash-border border-${side}`),
      ...['top', 'right', 'bottom', 'left'].map(side => `div.pseudo-shown::after border-${side}`),
      'line.dash-line stroke',
      'line.dash-odd stroke',
      'line.dash-percent stroke',
      'line.dot-scaled-up stroke',
      'line.dot-stretched stroke',
      'path.dot-calibrated stroke',
    ].toSorted(),
  )
})
