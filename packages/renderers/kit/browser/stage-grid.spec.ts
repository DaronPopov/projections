import {expect, test, type Page} from '@playwright/test'
import {build} from 'vite'
import {fileURLToPath} from 'node:url'
import {defaultThemeTokens} from '@githubnext/projections-renderer-sdk/protocol'

/**
 * A `CardGrid` straight in a `ContentView` stands its cards evenly on the stage however few they are, as the host's
 * stage-insets check measures it (`stageInsets`): a row of fewer cards than columns sits in the grid's tracks, which
 * run its width, as a last row partly filled does. A grid whose own tracks stop short of the stage still doesn't.
 */
const kit = fileURLToPath(new URL('../', import.meta.url))
const probeScript = fileURLToPath(new URL('../../testing/dist/probe.js', import.meta.url))

let stageHtml: Promise<string> | undefined
/** The stage grid page: the kit's styles and the default light theme's tokens, and its script bundled. */
function stagePage() {
  stageHtml ??= (async () => {
    const built = await build({
      root: kit,
      configFile: false,
      logLevel: 'warn',
      define: {'process.env.NODE_ENV': '"production"'},
      build: {
        write: false,
        minify: true,
        cssCodeSplit: false,
        lib: {entry: 'browser/stage-grid-page.ts', formats: ['iife'], name: 'stageGridPage', fileName: () => 'stage.js'},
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
    return `<!doctype html><html><head><style>:root{${variables}} body{margin:0} ${css}</style></head><body><div id="root"></div><script>${script.replaceAll('</script', '<\\/script')}</script></body></html>`
  })()
  return stageHtml
}

interface Insets {
  insets?: {top: number; right: number; bottom: number; left: number}
}

/** The stage-insets probe's insets, for the grid drawn with `cards` cards (and `columns` and `rule`, if given). */
async function insets(target: Page, cards: number, columns?: string, rule?: string) {
  await target.evaluate(([shown, tracks, css]) => globalThis.showStageGrid(shown, tracks, css), [cards, columns, rule] as const)
  await target.evaluate(() => document.fonts.ready)
  const measured = await target.evaluate(
    () =>
      new Promise<Insets>((resolve, reject) => {
        const channel = new MessageChannel()
        channel.port1.addEventListener('message', ({data}: MessageEvent<{id: number; result?: Insets; error?: string}>) => {
          if (data.id !== 1) return
          if (data.error) reject(new Error(data.error))
          else resolve(data.result ?? {})
        })
        channel.port1.start()
        window.postMessage({projectionsProbe: 0, type: 'connect'}, '*', [channel.port2])
        channel.port1.postMessage({id: 1, call: 'stageInsets'})
      }),
  )
  if (!measured.insets) throw new Error('No cards measured')
  return measured.insets
}

for (const width of [1280, 390]) {
  test(`a card grid on the stage is inset equally on its sides however few its cards (${width}px)`, async ({page: target}) => {
    await target.setViewportSize({width, height: 800})
    await target.setContent(await stagePage())
    await target.addScriptTag({path: probeScript})
    for (const cards of [1, 2, 4, 12]) {
      const {right, bottom, left} = await insets(target, cards)
      expect(
        Math.max(right, bottom, left) - Math.min(right, bottom, left),
        `${cards} cards: ${right}, ${bottom}, ${left}`,
      ).toBeLessThanOrEqual(1)
    }
  })
}

for (const [name, columns] of [
  ['named lines', '[start] repeat(auto-fill, minmax(min(100%, 14rem), 1fr)) [end]'],
  ['auto-fit', 'repeat(auto-fit, minmax(min(100%, 14rem), 1fr))'],
  ['a track set to 0px', '1fr 0px 1fr'],
] as const) {
  test(`a grid of few cards with ${name} is inset equally on its sides`, async ({page: target}) => {
    await target.setViewportSize({width: 1280, height: 800})
    await target.setContent(await stagePage())
    await target.addScriptTag({path: probeScript})
    for (const cards of [1, 2]) {
      const {right, bottom, left} = await insets(target, cards, columns)
      expect(
        Math.max(right, bottom, left) - Math.min(right, bottom, left),
        `${cards} cards: ${right}, ${bottom}, ${left}`,
      ).toBeLessThanOrEqual(1)
    }
  })
}

test('a grid whose own tracks stop short of the stage is still uneven on it', async ({page: target}) => {
  await target.setViewportSize({width: 1280, height: 800})
  await target.setContent(await stagePage())
  await target.addScriptTag({path: probeScript})
  const {right, left} = await insets(target, 2, '200px 200px')
  expect(right - left).toBeGreaterThan(400)
})

test("a card placed out of the grid's flow ends at its own edge, not the grid's", async ({page: target}) => {
  await target.setViewportSize({width: 1280, height: 800})
  await target.setContent(await stagePage())
  await target.addScriptTag({path: probeScript})
  const outOfFlow = '.pk .pk-card-grid { position: relative } .pk .pk-card-grid > :first-child { position: absolute; width: 200px }'
  const {right, left} = await insets(target, 1, undefined, outOfFlow)
  expect(right - left).toBeGreaterThan(400)
})
