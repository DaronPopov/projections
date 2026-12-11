import {expect, test} from '@playwright/test'
import {build} from 'vite'
import {fileURLToPath} from 'node:url'
import {defaultThemeTokens} from '@githubnext/projections-renderer-sdk/protocol'

/**
 * Entity cards listing their raw data as `Fields`, as the starter renderer draws them: a list with a data key as long
 * as an API's (`client_secret_expires_at`) or a policy action (`InstanceModerationNote#destroy?`) stacks, each value
 * under its name, and nothing in the card is clipped, at full and phone width, unchanged or in the diff.
 */
const kit = fileURLToPath(new URL('../', import.meta.url))

let page: Promise<string> | undefined
/** The field keys page: the kit's styles and the default light theme's tokens, and `field-keys-page.ts` bundled. */
function fieldKeysPage() {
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
        lib: {entry: 'browser/field-keys-page.ts', formats: ['iife'], name: 'fieldKeysPage', fileName: () => 'field-keys.js'},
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

for (const diff of [false, true]) {
  test(`a long data key wraps and nothing in a card is clipped, at every width (${diff ? 'diff' : 'unchanged'})`, async ({
    page: target,
  }) => {
    await target.setContent(await fieldKeysPage())
    const failures: string[] = []
    // Every grid of one to four columns, so cards come at every width from a phone's to a wide column's: a card about
    // 250px wide, with a key of 24 characters, was the one that clipped.
    for (let width = 280; width <= 1000; width += 8) {
      await target.evaluate(([marked, size]) => globalThis.showFieldKeys(marked, size), [diff, width] as const)
      const found = [
        ...(await target.evaluate(() => globalThis.fieldKeysClipping())),
        ...(await target.evaluate(() => globalThis.fieldKeysBreaks())).map(item => `breaks inside a word at ${item.text}`),
        ...(await target.evaluate(() => globalThis.fieldKeysCut())),
      ]
      failures.push(...found.map(failure => `${width}px: ${failure}`))
    }
    expect(failures).toEqual([])
  })
}

test('a list whose longest name is wider than half the card stacks, and one whose names fit keeps two columns', async ({page: target}) => {
  await target.setContent(await fieldKeysPage())
  // A phone: one column of cards, each about 250px wide.
  await target.evaluate(() => globalThis.showFieldKeys(true, 280))
  expect(await target.evaluate(() => globalThis.fieldKeysStacked())).toEqual({
    'entity:CredentialApplication': true,
    'entity:REST::V1::NotificationPolicy': true,
    'permission:manage_federation': true,
    'entity:Status': false,
  })
  // A stacked value starts under its name, indented, not beside it.
  const {name, value} = await target.evaluate(() => globalThis.fieldKeysFirstField('permission:manage_federation'))
  expect(value.top).toBeGreaterThanOrEqual(name.bottom - 1)
  expect(value.left).toBeGreaterThan(name.left)
})

test('a list whose names fit but leave its values a sliver stacks, and keeps two columns once they have room', async ({page: target}) => {
  await target.setContent(await fieldKeysPage())
  // A model's card of chips beside `callbacks` and `methods`: at 160px the names overflow half the card; at 220px they
  // fit, but leave the chips a column of a few characters; at 360px and wider the chips have room.
  for (const [width, stacked] of [
    [160, true],
    [220, true],
    [360, false],
    [390, false],
  ] as const) {
    await target.evaluate(([size]) => globalThis.showFieldKeysChips(size), [width] as const)
    expect(await target.evaluate(() => globalThis.fieldKeysStacked()), `at ${width}px`).toEqual({'model:Account': stacked})
  }
})

test('a list decides in layout units, so a stage scaled to fit or zoomed stacks the same lists', async ({page: target}) => {
  await target.setContent(await fieldKeysPage())
  await target.evaluate(() => globalThis.showFieldKeys(true, 280))
  const unscaled = await target.evaluate(() => globalThis.fieldKeysStacked())
  for (const scale of [0.5, 2]) {
    // Mounted afresh under the transform, so each list measures there.
    await target.evaluate(([size]) => globalThis.showFieldKeysScaled(size, 280), [scale] as const)
    expect(await target.evaluate(() => globalThis.fieldKeysStacked()), `at ${scale}×`).toEqual(unscaled)
  }
})
