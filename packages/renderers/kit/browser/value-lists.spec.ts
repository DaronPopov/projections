import {expect, test, type Page} from '@playwright/test'
import {build} from 'vite'
import {fileURLToPath} from 'node:url'
import {defaultThemeTokens} from '@githubnext/projections-renderer-sdk/protocol'

/**
 * An inline `ValueList` in the code font, in a card narrow enough that a long camelCase name wraps, keeps each
 * separator straight after its value's last character, whether the item is plain text, a selectable button or a
 * changed value in one: measured by the text-breaks check's own probe, which reports a separator set apart from its
 * value as well as one alone on a line. In a fact's narrow value column, a word and its separator just wider than the
 * column keep the separator inside it (the clipping check's probe). The separator is list punctuation, in the UI font.
 */
const kit = fileURLToPath(new URL('../', import.meta.url))
const probeScript = fileURLToPath(new URL('../../testing/dist/probe.js', import.meta.url))

/** What the checks' probe answers to `call` on a top-level page, its own parent. */
const probe = (target: Page, call: string) =>
  target.evaluate(
    name =>
      new Promise<unknown>((resolve, reject) => {
        const channel = new MessageChannel()
        channel.port1.addEventListener('message', ({data}: MessageEvent<{id: number; result?: unknown; error?: string}>) => {
          if (data.id !== 1) return
          if (data.error) reject(new Error(data.error))
          else resolve(data.result)
        })
        channel.port1.start()
        window.postMessage({projectionsProbe: 0, type: 'connect'}, '*', [channel.port2])
        channel.port1.postMessage({id: 1, call: name})
      }),
    call,
  )

let page: Promise<string> | undefined
/** The value list page: the kit's styles and the default light theme's tokens, and `value-list-page.ts` bundled. */
function valueListPage() {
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
        lib: {entry: 'browser/value-list-page.ts', formats: ['iife'], name: 'valueListPage', fileName: () => 'value-lists.js'},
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

test("a list's separator stays straight after a value that wraps, selectable or not", async ({page: target}) => {
  await target.setContent(await valueListPage())
  for (const emphasis of [1, 0]) {
    await target.evaluate(shown => globalThis.showValueLists(shown), emphasis)
    await target.evaluate(() => document.fonts.ready)
    // The long name wraps in every card, so its separator follows a value's second line: its text's lines, measured.
    const lines = await target.locator('.pk-value-item').evaluateAll(items =>
      items
        .filter(item => item.textContent.includes('closedByPullRequestsReferences'))
        .map(item => {
          const range = document.createRange()
          range.selectNodeContents(item)
          return new Set([...range.getClientRects()].filter(rect => rect.width > 0).map(rect => Math.round(rect.top))).size
        }),
    )
    expect(lines, `emphasis ${emphasis}`).toHaveLength(3)
    for (const count of lines) expect(count, `emphasis ${emphasis}`).toBeGreaterThan(1)
    expect(await target.evaluate(() => globalThis.textBreaks()), `emphasis ${emphasis}`).toEqual([])
  }
})

test('the text-breaks probe finds a separator set apart from its value on its line', async ({page: target}) => {
  await target.setContent(await valueListPage())
  await target.evaluate(() => globalThis.showValueLists(1))
  // A separator after a box as wide as the line, as one after a button that wraps was: left to right, right to left
  // (the separator on the value's left), and drawn at a tenth of its size, its gap less than its font size on screen.
  await target.locator('.pk').evaluate(root => {
    const list = (word: string, attributes = 'style="width:200px"') =>
      `<div ${attributes}><ul class="pk-value-list" data-separator="comma"><li class="pk-value-item" style="display:flex"><span style="flex:1">${word}</span><span class="pk-value-separator">,</span></li><li class="pk-value-item">x</li></ul></div>`
    const fixture = document.createElement('div')
    fixture.innerHTML = [
      list('References'),
      list('Mentions', 'dir="rtl" style="width:200px"'),
      list('Reviews', 'style="width:200px;transform:scale(0.1);transform-origin:0 0"'),
    ].join('')
    root.prepend(fixture)
  })
  const found = await target.evaluate(() => globalThis.textBreaks())
  expect(found).toEqual(['References|,', 'Mentions|,', 'Reviews|,'].map(text => expect.objectContaining({text, apart: expect.any(Number)})))
})

test("a card's subtitle in the code font breaks only between words", async ({page: target}) => {
  await target.setContent(await valueListPage())
  await target.evaluate(() => globalThis.showValueLists(1, true))
  await target.evaluate(() => document.fonts.ready)
  // It wraps: wider than its card.
  const lines = await target.locator('.pk-entity-card-subtitle').evaluateAll(subtitles =>
    subtitles.map(subtitle => {
      const range = document.createRange()
      range.selectNodeContents(subtitle)
      return new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size
    }),
  )
  expect(lines).toHaveLength(3)
  for (const count of lines) expect(count).toBeGreaterThan(1)
  expect(await target.evaluate(() => globalThis.textBreaks())).toEqual([])
})

test("a list in a fact's narrow value column keeps each separator inside its edge, cutting the word before it", async ({page: target}) => {
  await target.setContent(await valueListPage())
  await target.addScriptTag({path: probeScript})
  await target.evaluate(() => globalThis.showValueLists(1, false, true))
  await target.evaluate(() => document.fonts.ready)
  // Widths where a word and its comma, or a removed item's, are just wider than the value's column.
  for (let width = 170; width <= 330; width += 4) {
    await target.locator('.pk').evaluate((root, shown) => {
      if (root instanceof HTMLElement) root.style.width = `${shown}px`
    }, width)
    expect(await probe(target, 'clipping'), `${width}px`).toEqual([])
    expect(await target.evaluate(() => globalThis.textBreaks()), `${width}px`).toEqual([])
  }
})

test("a list's separator is prose punctuation, in the UI font at the size of the prose around it, beside code items", async ({
  page: target,
}) => {
  await target.setContent(await valueListPage())
  for (const facts of [false, true]) {
    await target.evaluate(shown => globalThis.showValueLists(1, false, shown), facts)
    await target.evaluate(() => document.fonts.ready)
    const fonts = await target.locator('.pk-value-separator').evaluateAll(marks =>
      marks.map(mark => {
        // The prose around the list: the list's own box, or, where the list is a code value (a fact's), the box
        // around that value.
        const list = mark.closest('.pk-value-list')
        const prose = list?.closest('[data-projections-identifier]')?.parentElement ?? list
        const [own, around] = [getComputedStyle(mark), getComputedStyle(prose ?? mark)]
        const item = mark.closest('[data-projections-identifier]')
        return {
          family: own.fontFamily === around.fontFamily,
          size: own.fontSize === around.fontSize,
          // The item it follows is code, in the monospace font.
          code: item !== null && getComputedStyle(item).fontFamily !== own.fontFamily,
        }
      }),
    )
    expect(fonts.length, `facts ${facts}`).toBeGreaterThan(10)
    for (const font of fonts) expect(font, `facts ${facts}`).toEqual({family: true, size: true, code: true})
    // The prose font moves nothing: every item is where it is with the separator in the code's own font.
    const places = () => target.locator('.pk-value-item').evaluateAll(items => items.map(item => item.getBoundingClientRect().top))
    const prose = await places()
    await target.addStyleTag({
      content: '.pk .pk-value-separator.pk-value-separator { font: inherit; line-height: inherit; align-self: auto }',
    })
    expect(await places(), `facts ${facts}`).toEqual(prose)
    await target
      .locator('style')
      .last()
      .evaluate(style => style.remove())
  }
})

test("inline code in prose never breaks inside a run of separators, such as a flag's `--`", async ({page: target}) => {
  await target.setContent(await valueListPage())
  await target.evaluate(() => document.fonts.ready)
  // Chromium broke `--body-file` between its hyphens at 163–166px.
  for (let width = 150; width <= 420; width += 1) {
    await target.evaluate(shown => globalThis.showProse(shown), width)
    expect(await target.evaluate(() => globalThis.textBreaks()), `${width}px`).toEqual([])
  }
})

test('code in running text (`Code`) breaks only between its words, never inside one', async ({page: target}) => {
  await target.setContent(await valueListPage())
  await target.evaluate(() => document.fonts.ready)
  for (let width = 60; width <= 300; width += 4) {
    await target.evaluate(shown => globalThis.showCode(shown), width)
    expect(await target.evaluate(() => globalThis.textBreaks()), `${width}px`).toEqual([])
  }
})

test('struck code is the size of the code beside it, and its sign the size of an arrived one, in a card or a code fact', async ({
  page: target,
}) => {
  await target.setContent(await valueListPage())
  for (const facts of [false, true]) {
    await target.evaluate(shown => globalThis.showValueLists(1, false, shown), facts)
    await target.evaluate(() => document.fonts.ready)
    const sizes = await target.evaluate(() => {
      const size = (selector: string) => {
        const found = document.querySelector(selector)
        if (!found) throw new Error(`No ${selector}`)
        return getComputedStyle(found).fontSize
      }
      return {
        struck: size('del.pk-value-mark > [data-projections-identifier]'),
        code: size('.pk-value-item > .pk-value-body [data-projections-identifier]'),
        removedSign: size('del.pk-value-mark > .pk-value-sign'),
        addedSign: size('ins.pk-value-mark > .pk-value-sign'),
      }
    })
    expect(sizes.struck, `facts ${facts}`).toBe(sizes.code)
    expect(sizes.removedSign, `facts ${facts}`).toBe(sizes.addedSign)
  }
})

test('removed prose with inline code keeps the prose font and size, as added prose does', async ({page: target}) => {
  await target.setContent(await valueListPage())
  await target.evaluate(() => globalThis.showProse(400))
  await target.evaluate(() => document.fonts.ready)
  const fonts = await target.evaluate(() => {
    const font = (selector: string) => {
      const found = document.querySelector(selector)
      if (!found) throw new Error(`No ${selector}`)
      const style = getComputedStyle(found)
      return `${style.fontFamily} ${style.fontSize}`
    }
    return {removed: font('del.pk-value-mark'), added: font('ins.pk-value-mark')}
  })
  expect(fonts.removed).toBe(fonts.added)
})

test("a list whose separators are its language's syntax draws them as code, in the items' font and size", async ({page: target}) => {
  await target.setContent(await valueListPage())
  await target.addScriptTag({path: probeScript})
  for (const facts of [false, true]) {
    await target.evaluate(shown => globalThis.showValueLists(1, false, shown, true), facts)
    await target.evaluate(() => document.fonts.ready)
    const fonts = await target.locator('.pk-value-separator').evaluateAll(marks =>
      marks.map(mark => {
        const item = mark.parentElement?.closest('[data-projections-identifier]')
        const [own, code] = [getComputedStyle(mark), getComputedStyle(item ?? mark)]
        return {family: own.fontFamily === code.fontFamily, size: own.fontSize === code.fontSize, inCode: item !== null}
      }),
    )
    expect(fonts.length, `facts ${facts}`).toBeGreaterThan(10)
    for (const font of fonts) expect(font, `facts ${facts}`).toEqual({family: true, size: true, inCode: true})
    expect(await probe(target, 'identifiers'), `facts ${facts}`).toEqual(expect.objectContaining({proportional: []}))
    expect(await target.evaluate(() => globalThis.textBreaks()), `facts ${facts}`).toEqual([])
  }
})
