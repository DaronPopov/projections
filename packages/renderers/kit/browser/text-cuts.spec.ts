import {expect, test} from '@playwright/test'
import {build} from 'vite'
import {fileURLToPath} from 'node:url'
import {defaultThemeTokens} from '@githubnext/projections-renderer-sdk/protocol'

/**
 * The wrap-before-truncating rule in HTML: a group's title longer than its band wraps between its words, the band
 * growing to hold it, rather than being cut on one line, and the `wrap-before-cut` measure (`textCuts`) reports a box
 * that cuts words on one line, with CSS or in script, but not one long word, status held to one line in its reserved
 * band, or a density cut (`densityCut`) that keeps its whole text in its title.
 */
const kit = fileURLToPath(new URL('../', import.meta.url))

let page: Promise<string> | undefined
function textCutPage() {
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
        lib: {entry: 'browser/text-cut-page.ts', formats: ['iife'], name: 'textCutPage', fileName: () => 'text-cuts.js'},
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

test("a group's long title wraps in its band, and only words cut on one line are reported", async ({page: target}) => {
  await target.setContent(await textCutPage())
  await target.evaluate(() => globalThis.showCuts(320))
  // The title wraps onto more lines, whole, with no ellipsis.
  expect(await target.evaluate(() => globalThis.titleLines())).toBeGreaterThan(1)
  const title = await target.locator('.pk-group-label').evaluate(element => ({
    clipped: element.scrollWidth > element.clientWidth + 0.5,
    text: element.textContent,
  }))
  expect(title.clipped).toBe(false)
  const cuts = await target.evaluate(() => globalThis.cuts())
  // Words cut with CSS, a density cut without its whole text in a title, and words cut in script are reported; one
  // long word, status in its band, a density cut with its whole text in its title, a placeholder (`{…}`) and a diff
  // card's excerpt are not. A density cut whose title doesn't hold its text is.
  expect(cuts.map(found => found.text)).toEqual([
    'Optimize the media library database',
    'Refresh upcoming and missing series',
    'Clean the cache directory',
    'Clean the transcode…',
    'Load configured implementation…',
    'Refresh…missing episodes',
  ])
})

test('a digest is never broken inside: whole on its own line where one holds it, else cut at a stable start', async ({page: target}) => {
  await target.setContent(await textCutPage())
  await target.evaluate(() => globalThis.showDigest(720))
  const wide = await target.evaluate(() => globalThis.digestBox())
  expect(wide.breaks).toBe(0)
  // Whole: its box is as wide as all its digits.
  expect(Math.abs(wide.width - wide.whole)).toBeLessThan(1)
  const widths: number[] = []
  for (const width of [320, 260]) {
    await target.evaluate(shown => globalThis.showDigest(shown), width)
    const narrow = await target.evaluate(() => globalThis.digestBox())
    expect(narrow.breaks, `${width}px`).toBe(0)
    expect(narrow.width, `${width}px`).toBeLessThan(narrow.whole)
    widths.push(narrow.width)
  }
  // The same 12 digits and its ellipsis at either width.
  const [first = 0, second = 0] = widths
  expect(Math.abs(first - second)).toBeLessThan(0.5)
})

test('the token rule: a parameter type moves to the next line whole, not broken at its hump', async ({page: target}) => {
  await target.setContent(await textCutPage())
  // Room for `function: WithInfoValidator` but not the whole parameter, as this browser's fonts draw them: the type
  // moves down whole.
  const {humps, whole} = await target.evaluate(() => globalThis.signatureWidths())
  for (const width of [Math.ceil(humps) + 4, Math.floor(whole) - 4]) {
    await target.evaluate(shown => globalThis.showSignature(shown), width)
    expect(await target.evaluate(() => globalThis.signatureLines()), `${width}px`).toEqual(['function:', 'WithInfoValidatorFunction'])
  }
  // Too narrow for the type alone, it breaks inside, at its humps.
  await target.evaluate(() => globalThis.showSignature(120))
  expect((await target.evaluate(() => globalThis.signatureLines())).slice(0, 2)).toEqual(['function:', 'WithInfo'])
})

test("a change's old and new values may break between them, and a side's list items each: no line breaks inside a word", async ({
  page: target,
}) => {
  await target.setContent(await textCutPage())
  for (const width of [200, 320]) {
    await target.evaluate(shown => globalThis.showChange(shown), width)
    expect(await target.evaluate(() => globalThis.changeBreaks()), `${width}px`).toEqual([])
  }
})

test('a box cut on one line is reported by whether its first word fits it, whatever the stage zoom', async ({page: target}) => {
  await target.setContent(await textCutPage())
  for (const scale of [0.5, 1, 3]) {
    await target.evaluate(zoom => globalThis.showZoomedCuts(zoom), scale)
    expect(
      (await target.evaluate(() => globalThis.cuts())).map(found => found.text),
      `×${scale}`,
    ).toEqual(['Optimize the media library database'])
  }
})
