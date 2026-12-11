import {expect, test} from '@playwright/test'
import {build} from 'vite'
import {fileURLToPath} from 'node:url'
import {defaultThemeTokens} from '@githubnext/projections-renderer-sdk/protocol'

/**
 * A card's fields as a renderer of a domain's events draws them with the kit: code `ValueList`s in `Fields`, inline or
 * stacked, with items longer than a line. The renderer checks' text measures run on the page.
 */
const kit = fileURLToPath(new URL('../', import.meta.url))

let page: Promise<string> | undefined
/** The field page: the kit's styles and the default light theme's tokens, and `field-page.ts` bundled. */
function fieldPage() {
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
        lib: {entry: 'browser/field-page.ts', formats: ['iife'], name: 'fieldPage', fileName: () => 'fields.js'},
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

for (const width of [260, 390]) {
  for (const layout of ['inline', 'stack'] as const) {
    test(`a field's ${layout} list starts on its name's line and breaks only between words (${width}px)`, async ({page: target}) => {
      await target.setContent(await fieldPage())
      await target.evaluate(([shown, laid]) => globalThis.showFields(shown, laid), [width, layout] as const)
      await target.evaluate(() => document.fonts.ready)
      expect(await target.evaluate(() => globalThis.nameLines())).toEqual([])
      expect(await target.evaluate(() => globalThis.textBreaks())).toEqual([])
    })
  }
}

test("a field's list of selectable items starts on its name's line", async ({page: target}) => {
  await target.setContent(await fieldPage())
  await target.evaluate(() => globalThis.showFields(260, 'inline', true))
  await expect(target.locator('.pk-value-select').first()).toBeVisible()
  await target.evaluate(() => document.fonts.ready)
  expect(await target.evaluate(() => globalThis.nameLines())).toEqual([])
  // Its separator follows its last character, in the button, on its last line.
  expect(await target.locator('.pk-value-select .pk-value-separator').count()).toBeGreaterThan(0)
  expect(await target.evaluate(() => globalThis.textBreaks())).toEqual([])
})

test("a selectable item's label of several runs keeps the spaces between them", async ({page: target}) => {
  await target.setContent(await fieldPage())
  await target.evaluate(() => globalThis.showRich())
  const [first, second] = await Promise.all(['.first', '.second'].map(selector => target.locator(selector).boundingBox()))
  expect((second?.x ?? 0) - ((first?.x ?? 0) + (first?.width ?? 0))).toBeGreaterThan(2)
})

test('the label-lines probe reads only the text that shows', async ({page: target}) => {
  await target.setContent(await fieldPage())
  // A value led by hidden text set apart from it (as a chip reserves room for a status it may show).
  await target.locator('body').evaluate(body => {
    body.innerHTML = `<dl style="display: grid; grid-template-columns: auto 1fr; align-items: baseline; gap: 8px; width: 300px">
      <dt>status</dt><dd style="position: relative; margin: 0"><span style="position: absolute; top: -30px; visibility: hidden">Removed</span>value</dd>
    </dl>`
  })
  expect(await target.evaluate(() => globalThis.nameLines())).toEqual([])
})

test('the text-breaks probe reads an identifier beside a list in a code value', async ({page: target}) => {
  await target.setContent(await fieldPage())
  // A code value holding a name that breaks inside a word, then a list.
  await target.locator('body').evaluate(body => {
    body.innerHTML = `<span data-projections-identifier="" style="font-family: monospace"><span data-projections-identifier="" style="display: inline-block; width: 8ch; overflow-wrap: anywhere">OrderFulfillmentService</span> <ul class="pk-value-list"><li class="pk-value-item">a</li></ul></span>`
  })
  expect((await target.evaluate(() => globalThis.textBreaks())).length).toBeGreaterThan(0)
})

test('the label-lines probe finds a name lined up with a later line of its value', async ({page: target}) => {
  await target.setContent(await fieldPage())
  // Wide enough that the fields keep two columns (a narrower card stacks them, its values' column too narrow to read),
  // and narrow enough that a value still wraps beside its name.
  await target.evaluate(() => globalThis.showFields(320, 'inline'))
  // An item that is an inline block takes its last line as its baseline, which the row lines its name up with.
  await target.locator('.pk').evaluate(root => {
    const style = document.createElement('style')
    style.textContent = '.pk .pk-value-item { display: inline-block }'
    root.append(style)
  })
  const found = await target.evaluate(() => globalThis.nameLines())
  expect(found.map(line => line.label)).toEqual(expect.arrayContaining(['handled by']))
  expect(found.every(line => line.offset < 0)).toBe(true)
})

test('the label-lines probe passes a value drawn under its name, indented', async ({page: target}) => {
  await target.setContent(await fieldPage())
  // A plain description list: each value under its name, indented by the browser's default margin.
  await target.locator('body').evaluate(body => {
    body.innerHTML = '<dl><dt>ID</dt><dd>a value under its name</dd><dt>Owner</dt><dd>another value</dd></dl>'
  })
  expect(await target.evaluate(() => globalThis.nameLines())).toEqual([])
})
