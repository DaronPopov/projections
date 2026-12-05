import {expect, test} from '@playwright/test'
import {openStage} from '@githubnext/projections-renderer-testing/playwright'
import type {CraftReport} from '@githubnext/projections-renderer-testing'
import {harnessInspector} from '@githubnext/projections-renderer-harness/playwright'

/**
 * The craft probe behind `touching`, `repeated-headers`, `chip-density` and `mixed-treatments`: it counts boxed values
 * (not change marks), finds boxes that touch and a unit's text painted over its own, tables whose cells repeat both headings in their visible text, and lines
 * that add a decorative color to another emphasis.
 */
test('the craft probe finds touching boxes, overlapping text, dense chips, repeated headings, mixed emphases and loose card status, and only those', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'chromium-desktop', 'One engine shows the probe works; the checks run in every one.')
  const stage = await openStage(page, harnessInspector(), {scenario: 'graph/service-platform', progress: 1, comparisonMode: 'diff'})
  await stage.measure('settle')
  const before = await stage.measure<CraftReport>('craft')
  expect(before.units.flatMap(unit => unit.touching)).toEqual([])
  expect(before.units.flatMap(unit => unit.overlapping)).toEqual([])
  expect(before.tables).toEqual([])
  await stage.frame.locator('body').evaluate(body => {
    const fixture = document.createElement('div')
    const pill = (text: string, style = '') =>
      `<span style="display:inline-block;padding:0 4px;border:1px solid #888;border-radius:3px;line-height:18px;${style}">${text}</span>`
    fixture.innerHTML = `
      <div class="touching" data-projections-unit="" style="width:400px">
        ${pill('a', 'margin-right:0')}${pill('b')}
        <span style="display:inline-block;width:8px"></span>${pill('c')}
      </div>
      <div class="dense" data-projections-unit="" style="width:400px">
        ${['one', 'two', 'three', 'four', 'five', 'six', 'seven'].map(text => pill(text, 'margin:4px')).join('')}
      </div>
      <div class="changes" data-projections-unit="" style="width:400px">
        ${['+a', '+b', '+c', '+d', '+e', '+f', '+g'].map(text => `<span data-change="added" style="display:inline-block;margin:4px;border:1px solid #888;border-radius:3px">${text}</span>`).join('')}
      </div>
      <div class="chip-changes" data-projections-unit="" style="width:400px">
        ${['+a', '+b', '+c', '+d', '+e', '+f', '+g'].map(text => `<span data-chip-change="added" style="display:inline-block;margin:4px;border:1px solid #888;border-radius:3px">${text}</span>`).join('')}
      </div>
      <div class="lines" data-projections-unit=""" style="width:600px">
        <p class="decorated">Build on <code style="color:var(--projections-color-accent)">os</code> for label</p>
        <p class="quiet">Steps <code>checkout@v5</code> <span style="color:var(--projections-color-fg-muted)">and 8 run steps</span></p>
      </div>
      <table class="in-cells" data-projections-unit=""><tbody><tr><td>${pill('x', 'margin-right:0')}${pill('y')}</td></tr></tbody></table>
      <div class="filled-change" data-projections-unit="" style="width:400px">
        <span data-chip-change="added" style="display:inline-block;padding:0 4px;border-radius:3px;background:#dafbe1;line-height:18px">new</span>${pill('old')}
      </div>
      <div class="value-change" data-projections-unit="" style="width:400px">
        <span class="pk-value-change">${pill('old', 'margin-right:0')}${pill('new')}</span>
      </div>
      <div class="twins" data-projections-unit="" style="display:flex;gap:16px;width:600px">
        <p class="twin" style="margin:0"><code>a.b</code></p>
        <p class="twin" style="margin:0;color:var(--projections-color-accent)">accent words</p>
      </div>
      <table class="grid" data-projections-unit="">
        <thead><tr><th>os × compiler</th><th>Transparent</th><th>Background</th></tr></thead>
        <tbody>
          <tr><th>windows</th><td>windows · Transparent</td><td>windows · Background</td></tr>
          <tr><th>macos</th><td>macos · Transparent</td><td>macos · Background</td></tr>
        </tbody>
      </table>
      <table class="marks" data-projections-unit="">
        <thead><tr><th>os × compiler</th><th>Transparent</th><th>Background</th></tr></thead>
        <tbody>
          <tr><th>windows</th><td>●<span class="sr-only"><span>windows · Transparent</span></span></td><td>●<span class="sr-only"><span>windows · Background</span></span></td></tr>
          <tr><th>macos</th><td>●<span class="sr-only"><span>macos · Transparent</span></span></td><td>●<span class="sr-only">macos · Background</span></td></tr>
        </tbody>
      </table>
      <table class="sparse" data-projections-unit="">
        <thead><tr><th>os × compiler</th><th>Transparent</th><th>Background</th></tr></thead>
        <tbody>
          <tr><th>windows</th><td>windows · Transparent</td><td>windows · Background</td></tr>
          <tr><th>macos</th><td></td><td></td></tr>
          <tr><th>ubuntu</th><td></td><td></td></tr>
          <tr><th>alpine</th><td></td><td></td></tr>
          <tr><th>freebsd</th><td></td><td></td></tr>
        </tbody>
      </table>
      <table class="split" data-projections-unit="">
        <thead><tr><th>os × compiler</th><th>TransparentCompiler</th></tr></thead>
        <tbody>
          <tr><th>windows</th><td>windows · Transparent<strong>Compiler</strong></td></tr>
          <tr><th>macos</th><td>macos · Transparent<strong>Compiler</strong></td></tr>
        </tbody>
      </table>
      <table class="short" data-projections-unit="">
        <thead><tr><th>build</th><th>Compiler</th><th>Mode</th><th>#</th><th>%</th></tr></thead>
        <tbody>
          <tr><th>windows</th><td>windows Compiler</td><td>windows Mode</td><td>3</td><td>40</td></tr>
        </tbody>
      </table>
      <ul style="list-style:none;margin:0;padding:0;width:240px">
        <li class="loose-card" data-entity-id="loose" style="border:1px solid #888">
          <p style="margin:8px">Runs on ubuntu</p>
          <div style="text-align:center"><span class="pk-status-text">Added</span></div>
        </li>
        <li class="banded-card" data-entity-id="banded" style="border:1px solid #888">
          <p style="margin:8px">Runs on ubuntu</p>
          <div style="text-align:center;background:#dafbe1;border-top:1px solid #4ac26b"><span class="pk-status-text">Added</span></div>
        </li>
        <li class="header-card" data-entity-id="header" style="border:1px solid #888">
          <div style="text-align:center"><span class="pk-status-text">Added</span></div>
          <p style="margin:8px">Runs on ubuntu</p>
        </li>
        <li class="diagram-card" data-entity-id="diagram" style="border:1px solid #888">
          <div style="text-align:center"><span class="pk-status-text">Added</span></div>
          <svg width="200" height="60"><rect x="8" y="8" width="80" height="40" fill="#ddd"></rect></svg>
        </li>
      </ul>
      <svg class="run-in" data-projections-unit="" width="240" height="60">
        <text x="8" y="20">Dependency · +1 dependent</text><text x="232" y="20" text-anchor="end">(see --adapter)</text>
        <text x="8" y="40">phoenix</text>
      </svg>
      <svg class="stacked" data-projections-unit="" width="240" height="80">
        <text x="8" y="20">Dependency</text><text x="232" y="20" text-anchor="end">1.2.0</text>
        <text x="8" y="36">phoenix</text>
        <g data-entity-id="inner"><text x="8" y="56">inner label</text></g><text x="12" y="56">outer label</text>
      </svg>`
    fixture.style.cssText = 'position:absolute;top:0;left:0;z-index:10;background:#fff;font:13px sans-serif'
    body.append(fixture)
  })
  const report = await stage.measure<CraftReport>('craft')
  const unit = (name: string) => {
    const found = report.units.find(item => item.unit.includes(name))
    if (!found) throw new Error(`No unit ${name}`)
    return found
  }
  expect(unit('touching').touching).toHaveLength(1)
  // One unit's text painted over its own: a kind line run into its detail. Lines 16px apart, and text another unit draws, are apart.
  expect(unit('run-in').overlapping).toHaveLength(1)
  expect(unit('stacked').overlapping).toEqual([])
  // Chips inside a table cell count; a value change's two pills may touch; two blocks alike in name are two lines.
  expect(unit('in-cells').touching).toHaveLength(1)
  expect(unit('value-change').touching).toEqual([])
  // A changed chip filled in its hue is a box like any other: it may not touch an unrelated chip.
  expect(unit('filled-change').touching).toHaveLength(1)
  expect(unit('twins').mixed).toEqual([])
  expect(unit('dense').boxes).toBe(7)
  expect(unit('changes').boxes).toBe(0)
  expect(unit('chip-changes').boxes).toBe(0)
  expect(unit('lines').mixed.map(line => line.line)).toEqual(['Build on os for label'])
  expect(report.tables.map(table => table.table)).toEqual(['table.grid', 'table.split'])
  // Status at a card's foot is a band reaching its sides and bottom; loose text there fails, and status above a card's text or diagram isn't a footer.
  expect(report.bands.map(band => band.card)).toEqual(['li.loose-card[data-entity-id="loose"]'])
})
