import {expect, test} from '@playwright/test'
import {build} from 'vite'
import {fileURLToPath} from 'node:url'
import {defaultThemeTokens} from '@githubnext/projections-renderer-sdk/protocol'
import type {Composition} from './group-page.js'

/**
 * Groups composed from the kit alone, with no CSS of their own: cards stacked in a group's body, groups stacked in a
 * selectable group's body, and bare content (a list, words) straight in one. Each meets the renderer checks by
 * construction: every item's ring is its own edge, whole over what it holds, no edge inside a group is drawn against
 * the group's, and no text touches it.
 */
const kit = fileURLToPath(new URL('../', import.meta.url))

let page: Promise<string> | undefined
/** The group page: the kit's styles and the default light theme's tokens, and `group-page.ts` bundled. */
function groupPage() {
  page ??= (async () => {
    const built = await build({
      root: kit,
      configFile: false,
      logLevel: 'warn',
      define: {'process.env.NODE_ENV': '"production"'},
      build: {
        write: false,
        minify: true,
        cssCodeSplit: false,
        lib: {entry: 'browser/group-page.ts', formats: ['iife'], name: 'groupPage', fileName: () => 'groups.js'},
      },
    })
    const chunks = (Array.isArray(built) ? built : [built]).flatMap(result => ('output' in result ? result.output : []))
    const script = chunks.flatMap(chunk => (chunk.type === 'chunk' ? [chunk.code] : [])).join('\n')
    const css = chunks
      .flatMap(chunk => (chunk.type === 'asset' && chunk.fileName.endsWith('.css') ? [String(chunk.source)] : []))
      .join('\n')
    const variables = Object.entries(defaultThemeTokens('light'))
      .map(([name, value]) => `--projections-${name}: ${value};`)
      .join('\n')
    return `<!doctype html><html><head><meta name="viewport" content="width=device-width"><style>:root{${variables}} ${css}</style></head><body><div id="root"></div><script>${script.replaceAll('</script', '<\\/script')}</script></body></html>`
  })()
  return page
}

const compositions: Composition[] = [
  'cards',
  'direct-cards',
  'selectable-cards',
  'folded-cards',
  'nested',
  'direct-nested',
  'padded-nested',
  'table-then-groups',
  'table-then-direct-groups',
  'captioned-table-then-groups',
  'bare-list',
  'bare-words',
]

for (const composition of compositions) {
  for (const width of [720, 390]) {
    test(`${composition}: every ring is its item's own edge, and no edge is drawn against a group's (${width}px)`, async ({
      page: target,
    }) => {
      await target.setContent(await groupPage())
      await target.evaluate(([shown, size]) => globalThis.showGroups(shown, size), [composition, width] as const)
      const units = await target.evaluate(() => globalThis.groupUnits())
      expect(units.length).toBeGreaterThan(0)
      const failures: string[] = (await target.evaluate(() => globalThis.groupFrames())).map(frame => JSON.stringify(frame))
      for (const state of ['hover', 'selected'] as const) {
        for (const id of units) {
          const found = await target.evaluate(([unit, ringState]) => globalThis.groupRing(unit, ringState), [id, state] as const)
          failures.push(...found.map(failure => `${id} (${state}): ${failure}`))
        }
      }
      expect(failures).toEqual([])
      // Nothing laid over an item takes its clicks.
      const {controls, missed} = await target.evaluate(() => globalThis.groupUnreachable())
      expect(controls).toBeGreaterThan(0)
      expect(missed).toEqual([])
    })
  }
}

for (const composition of ['table-then-groups', 'table-then-direct-groups'] as const) {
  test(`${composition}: what a table's group holds after the table ends the stage at its inset`, async ({page: target}) => {
    await target.setContent(await groupPage())
    await target.evaluate(shown => globalThis.showGroups(shown, 720), composition)
    const {insets} = await target.evaluate(() => globalThis.groupInsets())
    // The stage's own padding (12px), below as above: the last group's inset doesn't add to it. (Its right inset is
    // measured to the page's edge, past the stage.)
    expect({top: insets?.top, bottom: insets?.bottom, left: insets?.left}).toEqual({top: 12, bottom: 12, left: 12})
  })
}

test("a caption coming or going beside a group's table keeps the table, and the table stays flush", async ({page: target}) => {
  await target.setContent(await groupPage())
  await target.evaluate(() => globalThis.showGroups('table-then-groups', 720))
  const table = await target.locator('.pk-table-frame').elementHandle()
  for (const composition of ['captioned-table-then-groups', 'table-then-groups'] as const) {
    await target.evaluate(shown => globalThis.showGroups(shown, 720), composition)
    expect(await table.evaluate(frame => frame.isConnected), composition).toBe(true)
  }
  await target.evaluate(() => globalThis.showGroups('captioned-table-then-groups', 720))
  // The table's sides are the group's inner edges, inside its border.
  const edges = await target.evaluate(() => {
    const group = document.querySelector('.pk-group')
    const frame = document.querySelector('.pk-table-frame')?.getBoundingClientRect()
    if (!group || !frame) return undefined
    const box = group.getBoundingClientRect()
    const style = getComputedStyle(group)
    const inner = [box.left + Number.parseFloat(style.borderLeftWidth), box.right - Number.parseFloat(style.borderRightWidth)]
    return {inner, frame: [frame.left, frame.right]}
  })
  expect(edges?.frame).toEqual(edges?.inner)
})
