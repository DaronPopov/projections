import {expect, test, type Page} from '@playwright/test'
import {build} from 'vite'
import {fileURLToPath} from 'node:url'
import {defaultThemeTokens} from '@githubnext/projections-renderer-sdk/protocol'

/**
 * A `MatrixGrid` whose cells hold content (a runner label in code, a version in words, a count, a label of the
 * renderer's own) centres it on its capitals, in every cell and at any emphasis, measured by the label-centring and
 * centred-pixels checks' probe; straight in a group, it keeps the group's inset from its edge.
 */
const kit = fileURLToPath(new URL('../', import.meta.url))
const probeScript = fileURLToPath(new URL('../../testing/dist/probe.js', import.meta.url))

let page: Promise<string> | undefined
/** The relationship page: the kit's styles and the default light theme's tokens, and `matrix-page.ts` bundled. */
function matrixPage() {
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
        lib: {entry: 'browser/matrix-page.ts', formats: ['iife'], name: 'matrixPage', fileName: () => 'matrix.js'},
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

test("a matrix cell's content is centred on its capitals, whatever it holds", async ({page: target}) => {
  await target.setContent(await matrixPage())
  await target.addScriptTag({path: probeScript})
  for (const emphasis of [1, 0.5, 0]) {
    await target.evaluate(shown => globalThis.showMatrix(shown), emphasis)
    await target.evaluate(() => document.fonts.ready)
    await expect(target.locator('.pk-matrix-content')).toHaveCount(5)
    expect(await probe(target, 'labels'), `emphasis ${emphasis}`).toEqual([])
    expect(await probe(target, 'pixels'), `emphasis ${emphasis}`).toEqual([])
  }
})

test('a selectable cell is drawn as the cell it would be, and passes the same checks', async ({page: target}) => {
  await target.setContent(await matrixPage())
  await target.addScriptTag({path: probeScript})
  const shot = async (selectable: boolean) => {
    await target.evaluate(shown => globalThis.showMatrix(1, shown), selectable)
    await target.evaluate(() => document.fonts.ready)
    // Selection tints the selected cell: compare the grid with nothing selected but its geometry, its content's place
    // in it and its alignment (a native button centres its text).
    return target.locator('.pk-matrix-cell').evaluateAll(cells =>
      cells.map(cell => {
        const content = document.createRange()
        content.selectNodeContents(cell)
        return JSON.stringify([cell.getBoundingClientRect(), content.getBoundingClientRect(), getComputedStyle(cell).textAlign])
      }),
    )
  }
  const plain = await shot(false)
  expect(await shot(true)).toEqual(plain)
  await expect(target.locator('button.pk-matrix-cell[data-entity-id="run:ubuntu:20"]')).toBeVisible()
  expect(await probe(target, 'labels')).toEqual([])
  expect(await probe(target, 'pixels')).toEqual([])
})

// Straight in a group, the matrix is bare content: the group sets it in from its edge, so neither its row labels nor
// its cells touch the group's sides or bottom (the frame-edges check's probe).
test('a matrix straight in a group keeps its inset from the edge', async ({page: target}) => {
  await target.setContent(await matrixPage())
  await target.addScriptTag({path: probeScript})
  await target.evaluate(() => globalThis.showMatrix(1))
  await target.evaluate(() => document.fonts.ready)
  expect(await probe(target, 'frames')).toEqual([])
  // What it draws: its row labels at its start, its cells at its foot.
  const extent = (selector: string) =>
    target.locator(selector).evaluateAll(elements => {
      const boxes = elements.map(element => element.getBoundingClientRect())
      return {left: Math.min(...boxes.map(box => box.left)), bottom: Math.max(...boxes.map(box => box.bottom))}
    })
  const [group, labels, cells] = [await extent('.pk-group'), await extent('.pk-matrix-grid th'), await extent('.pk-matrix-cell')]
  const tokens = defaultThemeTokens('light')
  const [inset, border] = [Number.parseFloat(tokens['space-3']), Number.parseFloat(tokens['border-width'])]
  expect(labels.left - group.left - border).toBeCloseTo(inset, 1)
  expect(group.bottom - cells.bottom - border).toBeCloseTo(inset, 1)
  // Flush, as before the group set bare content in, its labels touch the group's start and its cells its foot.
  await target.addStyleTag({content: '.pk .pk-group > .pk-matrix { margin: 0 !important }'})
  const found = await probe(target, 'frames')
  expect(found).toEqual(
    expect.arrayContaining([
      expect.objectContaining({element: 'section.pk-group', text: 'os', side: 'left', inset: 0}),
      expect.objectContaining({element: 'section.pk-group', side: 'bottom'}),
    ]),
  )
})
