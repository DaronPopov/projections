import {expect, test} from '@playwright/test'
import {build} from 'vite'
import {fileURLToPath} from 'node:url'
import {defaultThemeTokens} from '@githubnext/projections-renderer-sdk/protocol'

/**
 * A kit card's content sits as far from its bottom edge as from its top (`--pk-card-inset-block`), however the card
 * ends: at its name, after facts, fields, a value list, chips, plain relationships, relationships drawn on several
 * lines or a renderer's own note; and, in a comparison, above its status band. Measured as the `card-insets` renderer
 * check measures it, at desktop and phone width.
 */
const kit = fileURLToPath(new URL('../', import.meta.url))

let page: Promise<string> | undefined
/** The card insets page: the kit's styles and the default light theme's tokens, and `card-insets-page.ts` bundled. */
function insetsPage() {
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
        lib: {entry: 'browser/card-insets-page.ts', formats: ['iife'], name: 'cardInsetsPage', fileName: () => 'insets.js'},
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
    return `<!doctype html><html><head><style>:root{${variables}} ${css}</style></head><body><div id="root"></div><script>${script.replaceAll('</script', '<\\/script')}</script></body></html>`
  })()
  return page
}

/** The cards the page draws, one for each way a card ends. */
const endings = [
  'no-body',
  'facts',
  'fields',
  'value-list',
  'code-values',
  'code-title',
  'code-subtitle',
  'chips',
  'relationships',
  'relationship-lines',
  'note',
]

for (const width of [1280, 390]) {
  test(`a card's content is inset equally top and bottom however it ends, with no status band in an extraction (${width}px)`, async ({
    page: target,
  }) => {
    await target.setViewportSize({width, height: 900})
    await target.setContent(await insetsPage())
    await expect(target.locator('.pk-entity-card')).toHaveCount(endings.length)
    await expect(target.locator('[data-change-footer]')).toHaveCount(0)
    const insets = await target.evaluate(() => globalThis.cardInsets())
    expect(insets.map(({card}) => /data-entity-id="([^"]+)"/u.exec(card)?.[1])).toEqual(endings)
    for (const {card, top, bottom} of insets) {
      expect(Math.abs(top - bottom), `${card}: ${top}px above, ${bottom}px below`).toBeLessThanOrEqual(2)
    }
  })
}

for (const width of [1280, 390]) {
  test(`in a comparison a card's content is inset as far above its status band as below its top, or above its edge when it has none (${width}px)`, async ({
    page: target,
  }) => {
    await target.setViewportSize({width, height: 900})
    await target.setContent(await insetsPage())
    await target.evaluate(() => globalThis.showCardInsets(true))
    await expect(target.locator('.pk-entity-card')).toHaveCount(endings.length + 1)
    await expect(target.locator('.pk-entity-card-foot')).toHaveCount(endings.length)
    const insets = await target.evaluate(() => globalThis.cardInsets())
    expect(insets.map(({card}) => /data-entity-id="([^"]+)"/u.exec(card)?.[1])).toEqual([...endings, 'note-hugging'])
    for (const {card, top, bottom} of insets) {
      expect(Math.abs(top - bottom), `${card}: ${top}px above, ${bottom}px below`).toBeLessThanOrEqual(2)
    }
  })
}
