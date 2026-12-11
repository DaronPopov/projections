import {expect, test} from '@playwright/test'
import {build} from 'vite'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {defaultThemeTokens} from '@githubnext/projections-renderer-sdk/protocol'

/**
 * A kit card's content sits as far from its bottom edge as from its top (`--pk-card-inset-block`), however the card
 * ends: at its name (in code too), after facts, fields, a value list (of code too), chips, plain relationships,
 * relationships drawn on several lines, a renderer's own note or, in a comparison, a row's change status on a line of
 * its own; and, in a comparison, above its status band. Measured as the `card-insets` renderer check measures it, at
 * desktop and phone width, and with a monospace face whose metrics
 * set code high on its lines.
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
  'code-value-stack',
  'chips',
  'relationships',
  'relationship-lines',
  'note',
  'status-row',
]

/**
 * The theme's monospace face, Projector Mono, with an ascent of 130% and no descent: code sits on its line's baseline
 * beside the words, its content area high in the line, as a platform's font metrics may set it (a trial's Linux
 * sandbox measured a card ending in code 7.3px below its top and 10.5px above its bottom). The card's lines are where
 * they always are.
 */
function highMono(): string {
  const font = readFileSync(fileURLToPath(import.meta.resolve('@githubnext/projections-renderer-sdk/fonts/projector-mono.woff2')))
  return `<style>@font-face{font-family:'High Mono';src:url(data:font/woff2;base64,${font.toString('base64')}) format('woff2');font-weight:400 700;ascent-override:130%;descent-override:0%} :root{--projections-font-family-mono:'High Mono'}</style>`
}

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
  test(`a card ending in code, or named in code, is measured inset equally when the code sits high on its lines (${width}px)`, async ({
    page: target,
  }) => {
    await target.setViewportSize({width, height: 900})
    await target.setContent((await insetsPage()).replace('</head>', `${highMono()}</head>`))
    await target.evaluate(() => document.fonts.ready)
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
    await expect(target.locator('.pk-entity-card')).toHaveCount(endings.length + 2)
    await expect(target.locator('.pk-entity-card-foot')).toHaveCount(endings.length + 1)
    const insets = await target.evaluate(() => globalThis.cardInsets())
    expect(insets.map(({card}) => /data-entity-id="([^"]+)"/u.exec(card)?.[1])).toEqual([
      ...endings,
      'note-hugging',
      'status-row-unchanged',
    ])
    for (const {card, top, bottom} of insets) {
      expect(Math.abs(top - bottom), `${card}: ${top}px above, ${bottom}px below`).toBeLessThanOrEqual(2)
    }
  })
}

for (const [width, fonts] of [
  [1280, 'the theme fonts'],
  [390, 'the theme fonts'],
  [1280, 'a monospace face set high on its lines'],
] as const) {
  test(`a card holding only its name, in code or in words, centres it on its capitals (${width}px, ${fonts})`, async ({page: target}) => {
    await target.setViewportSize({width, height: 900})
    const html = await insetsPage()
    await target.setContent(fonts === 'the theme fonts' ? html : html.replace('</head>', `${highMono()}</head>`))
    await target.evaluate(() => globalThis.showNameCards())
    await expect(target.locator('.pk-entity-card')).toHaveCount(2)
    await target.evaluate(() => document.fonts.ready)
    expect(await target.evaluate(() => globalThis.offCentre())).toEqual([])
  })
}

test('a card ending in a block held taller than its line is measured with blank room at its foot', async ({page: target}) => {
  await target.setContent(await insetsPage())
  await target.evaluate(() => globalThis.showBlankFoot())
  await target.evaluate(() => document.fonts.ready)
  const [inset] = await target.evaluate(() => globalThis.cardInsets())
  expect(inset, 'one card').toBeDefined()
  // Its line is 20px in a block at least 32px tall: 12px more below it than the card's own inset.
  expect((inset?.bottom ?? 0) - (inset?.top ?? 0)).toBeGreaterThan(2)
})
