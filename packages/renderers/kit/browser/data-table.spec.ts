import {expect, test, type Page} from '@playwright/test'
import {build} from 'vite'
import {fileURLToPath} from 'node:url'
import {defaultThemeTokens} from '@githubnext/projections-renderer-sdk/protocol'
import type {TableMode} from './data-table-page.js'

/**
 * A renderer that draws its items with the kit's `DataTable` in a `Group`, as the kit's guide composes them, passes the
 * label-centring and frame-edges checks by construction: a cell's text, a code column's identifiers and the pills a
 * changed value or a rename shows are centred on their capitals, a row's status and pills are on whole pixels however
 * tall the row, and the group's edge is drawn as the check allows, in
 * every comparison mode, measured by the checks' own probe, with folds in the table and around a card grid beside it.
 */
const kit = fileURLToPath(new URL('../', import.meta.url))
const probeScript = fileURLToPath(new URL('../../testing/dist/probe.js', import.meta.url))

let page: Promise<string> | undefined
/** The data table page: the kit's styles and the default light theme's tokens, and `data-table-page.ts` bundled. */
function tablePage() {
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
        lib: {entry: 'browser/data-table-page.ts', formats: ['iife'], name: 'dataTablePage', fileName: () => 'table.js'},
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

/** The tallest holder the centred-pixels check measures a centred box in, CSS px (its `wholePixelLargest`). */
const centredRoom = 48

const modes: TableMode[] = [
  {diff: true, progress: 1, emphasis: 1},
  {diff: false, progress: 1, emphasis: 1},
  {diff: false, progress: 0.25, emphasis: 0.5},
  {diff: false, progress: 1, emphasis: 0},
  // Folds: a fold's band in the table draws the frame's edge as its rows do, and cards between folds in a group are
  // set in from its edge.
  {diff: true, progress: 1, emphasis: 1, folded: true},
  // Rows that wrap, as tall as their lines, whose height needn't be whole or even: the status and a changed version's
  // pills beside a summary on two lines still land on whole pixels.
  {diff: true, progress: 1, emphasis: 1, long: true},
  {diff: false, progress: 1, emphasis: 1, long: true},
  // Rows in groups, under the Changes scope: each group's heading once, and its own fold.
  {diff: true, progress: 1, emphasis: 1, folded: true, grouped: true},
  {diff: false, progress: 0.25, emphasis: 0.5, grouped: true},
]

test('a DataTable in a Group, and Tags, centre their labels on their capitals, and edges are drawn over corners', async ({
  page: target,
}) => {
  test.setTimeout(120_000)
  await target.setContent(await tablePage())
  await target.addScriptTag({path: probeScript})
  for (const mode of modes) {
    await target.evaluate(shown => globalThis.showTable(shown), mode)
    await expect(target.locator('[data-entity-id="engine"]')).toBeVisible()
    if (mode.diff || mode.emphasis > 0) await expect(target.locator('.pk-change-pill').first()).toBeVisible()
    await target.evaluate(() => document.fonts.ready)
    // The probe answers its parent: a top-level page is its own.
    const probe = (call: string) =>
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
    expect(await probe('labels'), JSON.stringify(mode)).toEqual([])
    expect(await probe('frames'), JSON.stringify(mode)).toEqual([])
    expect(await probe('pixels'), JSON.stringify(mode)).toEqual([])
    // Each row's status (centred on whole pixels, `pk-pixel-centred`) is a whole number of pixels from its cell's top, at most a pixel above
    // its centre: the gap below it is as large, and less than two pixels larger.
    const statuses = await target.locator('.pk-change-status.pk-pixel-centred').evaluateAll(each =>
      each.map(status => {
        const [box, cell] = [status.getBoundingClientRect(), (status.parentElement ?? status).getBoundingClientRect()]
        return {above: box.top - cell.top, below: cell.bottom - box.bottom}
      }),
    )
    expect(statuses.length, JSON.stringify(mode)).toBeGreaterThan(0)
    for (const {above, below} of statuses) {
      expect(Math.abs(above - Math.round(above)), JSON.stringify(mode)).toBeLessThan(0.02)
      expect(below - above, JSON.stringify(mode)).toBeGreaterThanOrEqual(-0.02)
      expect(below - above, JSON.stringify(mode)).toBeLessThan(2)
    }
    // So is every pill a changed cell centres in its row, a whole number of pixels below the row's inner top, in a row of
    // one line or one a wrapped summary makes taller: its arrow, in another font, never carries it off them. Rows as
    // tall as the centred-pixels check measures in (`centredRoom`): a change wrapped onto lines of its own fills its
    // cell, as tall as its lines, and isn't centred.
    const pills = await target.locator('.pk-table-row .pk-change-pill').evaluateAll((each, room) => {
      return each.flatMap(pill => {
        const row = pill.closest('.pk-table-row')
        if (!row || getComputedStyle(pill).visibility === 'hidden' || row.getBoundingClientRect().height > room) return []
        const inner = row.getBoundingClientRect().top + Number.parseFloat(getComputedStyle(row).borderTopWidth)
        return [{row: row.getAttribute('data-entity-id'), above: pill.getBoundingClientRect().top - inner}]
      })
    }, centredRoom)
    if (mode.diff || mode.emphasis > 0) expect(pills.length, JSON.stringify(mode)).toBeGreaterThan(0)
    for (const {row, above} of pills) {
      expect(Math.abs(above - Math.round(above)), `${row} ${above}px ${JSON.stringify(mode)}`).toBeLessThan(0.02)
    }
  }
})

test('a long value, changed or one identifier with no spaces, wraps within its column, in the diff and while it changes', async ({
  page: target,
}) => {
  await target.setContent(await tablePage())
  for (const mode of [
    {diff: true, progress: 1, emphasis: 1, long: true},
    {diff: false, progress: 0.25, emphasis: 0.5, long: true},
  ] satisfies TableMode[]) {
    await target.evaluate(shown => globalThis.showTable(shown), mode)
    for (const id of ['linter', 'factory']) {
      const cell = target.locator(`[data-entity-id="${id}"] > .pk-table-cell`).nth(3)
      await expect(cell).toBeVisible()
      const measured = await cell.evaluate(element => {
        const box = element.getBoundingClientRect()
        const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
        // The table's own limit (`--pk-table-fit-max`), in rem.
        const fit = Number.parseFloat(getComputedStyle(element.closest('.pk-table') ?? element).getPropertyValue('--pk-table-fit-max'))
        const parts = [...element.querySelectorAll('.pk-change-pill, .pk-table-reserve')].map(part => part.getBoundingClientRect())
        return {width: box.width, limit: fit * rem, outside: parts.filter(part => part.right > box.right + 0.5).length}
      })
      // Its column grows to the table's limit, the cell's padding beside it, and no further: its values wrap inside it.
      expect(measured.width, JSON.stringify(mode)).toBeLessThan(measured.limit + 40)
      expect(measured.outside, JSON.stringify(mode)).toBe(0)
    }
  }
})

/** What the checks' probe answers to `call` on a top-level page, its own parent. */
const probeOn = (target: Page, call: string) =>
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

test('a table whose columns all fit still fills its frame, its Change column at the right edge', async ({page: target}) => {
  await target.setContent(await tablePage())
  await target.addScriptTag({path: probeScript})
  for (const mode of [
    {diff: true, progress: 1, emphasis: 1, fit: true},
    {diff: false, progress: 0.25, emphasis: 0.5, fit: true, folded: true},
  ] satisfies TableMode[]) {
    await target.evaluate(shown => globalThis.showTable(shown), mode)
    await expect(target.locator('[data-entity-id="engine"]')).toBeVisible()
    const edges = await target
      .locator('.pk-table-frame')
      .first()
      .evaluate(frame => {
        const right = (element: Element | null) => element?.getBoundingClientRect().right ?? 0
        const table = frame.querySelector('.pk-table')
        return {
          frame: right(frame),
          rows: [...(table?.querySelectorAll(':scope > .pk-table-row') ?? [])].map(right),
          statuses: [...(table?.querySelectorAll('.pk-table-status') ?? [])].map(right),
          // The first column keeps the width its content asks for: the spare width is past the last column.
          first: (table?.querySelector('[data-entity-id="engine"] > .pk-table-cell')?.getBoundingClientRect().width ?? 0) < 200,
        }
      })
    // The rows end at the frame's edge; the Change column inside a row's right line.
    for (const right of edges.rows) expect(Math.abs(right - edges.frame), JSON.stringify(mode)).toBeLessThan(0.5)
    for (const right of edges.statuses) expect(edges.frame - right, JSON.stringify(mode)).toBeLessThan(1.5)
    expect(edges.statuses.length, JSON.stringify(mode)).toBeGreaterThan(1)
    expect(edges.first, JSON.stringify(mode)).toBe(true)
    expect(await probeOn(target, 'frames'), JSON.stringify(mode)).toEqual([])
  }
})

test('a column of value lists that wrap keeps the table to its frame, every column in view', async ({page: target}) => {
  await target.setContent(await tablePage())
  await target.addScriptTag({path: probeScript})
  for (const width of [1280, 600, 390]) {
    await target.setViewportSize({width, height: 900})
    for (const mode of [
      {diff: true, progress: 1, emphasis: 1, listed: true},
      {diff: false, progress: 0.25, emphasis: 0.5, listed: true},
    ] satisfies TableMode[]) {
      await target.evaluate(shown => globalThis.showTable(shown), mode)
      await expect(target.locator('[data-entity-id="engine"]')).toBeVisible()
      const measured = await target
        .locator('.pk-table-frame')
        .first()
        .evaluate(frame => {
          const scroll = frame.querySelector('.pk-table-scroll')
          if (!scroll) throw new Error('The table has no scroll box')
          const lists = [...frame.querySelectorAll('.pk-table-cell[data-wrap] .pk-value-list')].map(list => {
            const tops = new Set([...list.querySelectorAll('.pk-value-item')].map(item => Math.round(item.getBoundingClientRect().top)))
            return tops.size
          })
          const statuses = [...frame.querySelectorAll('.pk-table-status')].map(status => status.getBoundingClientRect().right)
          // A wrapped list ends inside its row, and every cell is at least as wide as its heading's first word.
          const spills = [...frame.querySelectorAll('.pk-table-cell[data-wrap] .pk-value-list')].filter(list => {
            const row = list.closest('.pk-table-row')
            return row !== null && list.getBoundingClientRect().bottom > row.getBoundingClientRect().bottom + 0.5
          }).length
          // Each item of a list in a changed value's pill is inside the pill, and each pill inside its cell.
          const outside = [...frame.querySelectorAll('.pk-table-cell[data-wrap] .pk-change-pill')].flatMap(pill => {
            const box = pill.getBoundingClientRect()
            const cell = pill.closest('.pk-table-cell')?.getBoundingClientRect()
            const items = [...pill.querySelectorAll('.pk-value-item')].filter(
              item => item.getBoundingClientRect().bottom > box.bottom + 0.5,
            )
            return [...items, ...(cell && box.right > cell.right + 0.5 ? [pill] : [])]
          }).length
          // A plain value that wraps keeps its lines' own boxes, with none of a trimmed label's padding.
          const padded = [
            ...frame.querySelectorAll('.pk-table-row:not(.pk-table-head) > .pk-table-cell[data-wrap] .pk-table-text.pk-label'),
          ].filter(text => getComputedStyle(text).paddingTop !== '0px' || getComputedStyle(text).paddingBottom !== '0px').length
          const crushed = [...frame.querySelectorAll('.pk-table-head > .pk-table-cell')].filter(
            cell => cell.scrollWidth > cell.clientWidth + 1,
          ).length
          return {
            overflow: scroll.scrollWidth - scroll.clientWidth,
            lists,
            statuses,
            frame: frame.getBoundingClientRect().right,
            spills,
            crushed,
            outside,
            padded,
          }
        })
      const label = `${width}px ${JSON.stringify(mode)}`
      // Where the frame has room for every column and the list's least width, nothing is past it: the table doesn't scroll
      // sideways, and every Change cell is inside its right edge. A narrower frame scrolls instead, crushing no column.
      if (width > 600) {
        expect(measured.overflow, label).toBeLessThanOrEqual(1)
        for (const right of measured.statuses) expect(measured.frame - right, label).toBeLessThan(1.5)
      }
      expect(measured.crushed, label).toBe(0)
      expect(measured.spills, label).toBe(0)
      expect(measured.outside, label).toBe(0)
      expect(measured.padded, label).toBe(0)
      // Each list wraps onto lines in its cell rather than widening the column.
      for (const lines of measured.lists) expect(lines, label).toBeGreaterThan(1)
      expect(await probeOn(target, 'clipping'), label).toEqual([])
      expect(await probeOn(target, 'textBreaks'), label).toEqual([])
    }
  }
})

test("grouped rows: each group's heading once above its rows, sorted within it, its unchanged rows folded on their own", async ({
  page: target,
}) => {
  await target.setContent(await tablePage())
  await target.addScriptTag({path: probeScript})
  await target.evaluate(() => globalThis.showTable({diff: true, progress: 1, emphasis: 1, folded: true, grouped: true}))
  const order = await target.locator('.pk-table > .pk-table-row:not(.pk-table-head)').evaluateAll(rows =>
    rows.map(row => {
      if (row.classList.contains('pk-table-group')) return `# ${row.textContent.trim()}`
      if (row.classList.contains('pk-table-fold')) return `fold ${row.textContent.trim()}`
      return row.getAttribute('data-entity-id')
    }),
  )
  // The E group: three changed rows shown, its two unchanged ones folded; the L group: its change, its unchanged
  // ones folded apart from the E group's.
  expect(order).toEqual([
    '# Starting with E',
    'engine',
    'export',
    'events',
    'fold 2 unchanged packages',
    '# Starting with L',
    'fold 2 unchanged packages',
    'linker',
  ])
  // A heading is no item and holds no change mark; the frame's checks pass with it.
  await expect(target.locator('.pk-table-group[data-entity-id], .pk-table-group [data-change]')).toHaveCount(0)
  // Each heading spans every column, the Change column among them, for assistive technology as it does on screen.
  const columns = await target.locator('.pk-table-head > [role="columnheader"]').count()
  for (const span of await target
    .locator('.pk-table-group > [role="rowheader"]')
    .evaluateAll(cells => cells.map(cell => cell.getAttribute('aria-colspan')))) {
    expect(span).toBe(String(columns))
  }
  expect(await probeOn(target, 'frames')).toEqual([])
  // No change hue is painted in or around a heading.
  const accents = JSON.stringify(await probeOn(target, 'accents'))
  expect(accents).not.toContain('pk-table-group')
  expect(await probeOn(target, 'clipping')).toEqual([])
})

test("a cell that wraps keeps its lines' room from the row's lines, in the diff and while it changes", async ({page: target}) => {
  await target.setContent(await tablePage())
  for (const mode of [
    {diff: true, progress: 1, emphasis: 1, long: true},
    {diff: false, progress: 0.25, emphasis: 0.5, long: true},
  ] satisfies TableMode[]) {
    await target.evaluate(shown => globalThis.showTable(shown), mode)
    await target.evaluate(() => document.fonts.ready)
    // The added row's summary and the unchanged row's long identifier, each on two lines: from the top of the first
    // line's box and the bottom of the last's to the row's edges.
    const room = await target.locator('[data-entity-id="formatter"], [data-entity-id="factory"]').evaluateAll(rows =>
      rows.map(row => {
        const text = row.querySelectorAll('.pk-table-text')[3]
        const range = document.createRange()
        if (text) range.selectNodeContents(text)
        const lines = [...range.getClientRects()]
        const box = row.getBoundingClientRect()
        return {
          lines: new Set(lines.map(line => Math.round(line.top))).size,
          above: (lines[0]?.top ?? 0) - box.top,
          below: box.bottom - (lines.at(-1)?.bottom ?? 0),
        }
      }),
    )
    expect(room, JSON.stringify(mode)).toHaveLength(2)
    for (const {lines, above, below} of room) {
      expect(lines, JSON.stringify(mode)).toBeGreaterThan(1)
      expect(above, JSON.stringify(mode)).toBeGreaterThanOrEqual(2)
      expect(below, JSON.stringify(mode)).toBeGreaterThanOrEqual(2)
    }
  }
})

test('a long changed value keeps every row in place whether it is marked or not, and as it switches version', async ({page: target}) => {
  await target.setContent(await tablePage())
  const rows = async (mode: TableMode) => {
    await target.evaluate(shown => globalThis.showTable(shown), mode)
    await expect(target.locator('[data-entity-id="linter"]')).toBeVisible()
    return target.locator('.pk-table > .pk-table-row').evaluateAll(each =>
      each.map(row => {
        const box = row.getBoundingClientRect()
        return [row.getAttribute('data-entity-id'), box.top, box.height, box.width].join(' ')
      }),
    )
  }
  for (const progress of [0.25, 0.75]) {
    const marked = await rows({diff: false, progress, emphasis: 1, long: true})
    expect(await rows({diff: false, progress, emphasis: 0, long: true}), `at ${progress}`).toEqual(marked)
  }
  // Each version is reserved in its own font, so the switch from Before to After moves nothing.
  expect(await rows({diff: false, progress: 0.6, emphasis: 0, long: true})).toEqual(
    await rows({diff: false, progress: 0.4, emphasis: 0, long: true}),
  )
})

test("a fold keeps the frame's left edge when a table with a frozen column scrolls sideways", async ({page: target}, info) => {
  test.skip(!info.project.name.endsWith('desktop'), "A phone's wide layout viewport doesn't scroll this table the same way.")
  await target.setViewportSize({width: 600, height: 500})
  await target.setContent(await tablePage())
  await target.evaluate(() => globalThis.showTable({diff: true, progress: 1, emphasis: 1, folded: true}))
  // Wider than its frame, scrolled past its first column.
  await target.addStyleTag({content: '.pk .pk-table.pk-table { min-width: 1200px }'})
  await target
    .locator('.pk-table-scroll')
    .first()
    .evaluate(scroll => {
      scroll.scrollLeft = 200
    })
  const box = async (selector: string) => {
    const found = await target.locator(selector).first().boundingBox()
    if (!found) throw new Error(`${selector} isn't shown`)
    return found
  }
  const frame = await box('.pk-table-scroll')
  const fold = await box('.pk-table-fold')
  // The heading draws the frame's edge in its own neutral color, as a fold does.
  const row = await box('.pk-table > .pk-table-head')
  // A strip across the frame's left edge, at the device's scale: the darkest pixel in it beside the fold, and beside
  // the heading, are the edge's, however a fractional scale spreads it.
  const clip = {x: Math.floor(frame.x) - 1, y: Math.floor(frame.y), width: 3, height: Math.ceil(frame.height)}
  const picture = await target.screenshot({clip, animations: 'disabled', scale: 'device'})
  const [beside, besideRow] = await target.evaluate(
    async ({url, ys}) => {
      const image = new Image()
      image.src = url
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const context = canvas.getContext('2d')
      if (!context) throw new Error('No 2D canvas')
      context.drawImage(image, 0, 0)
      const scale = image.height / ys.height
      return ys.at.map(y => {
        const pixels = context.getImageData(0, Math.round(y * scale), image.width, 1).data
        let darkest = 255
        for (let index = 0; index < pixels.length; index += 4) {
          darkest = Math.min(darkest, ((pixels[index] ?? 255) + (pixels[index + 1] ?? 255) + (pixels[index + 2] ?? 255)) / 3)
        }
        return darkest
      })
    },
    {
      url: `data:image/png;base64,${picture.toString('base64')}`,
      ys: {height: clip.height, at: [fold.y + fold.height / 2 - clip.y, row.y + row.height / 2 - clip.y]},
    },
  )
  expect(Math.abs((beside ?? 255) - (besideRow ?? 0))).toBeLessThan(24)
})

test('a fitted column narrower than its content wraps its code between words, nothing past its cell or under the Change column', async ({
  page: target,
}) => {
  await target.setContent(await tablePage())
  await target.addScriptTag({path: probeScript})
  // The forem trial's settings at its image's width (1280px), and narrower while the fitted columns can still wrap.
  for (const width of [1280, 1100]) {
    await target.setViewportSize({width, height: 900})
    for (const mode of [
      {diff: true, progress: 1, emphasis: 1, settings: true},
      {diff: false, progress: 1, emphasis: 0, settings: true},
    ] satisfies TableMode[]) {
      await target.evaluate(shown => globalThis.showTable(shown), mode)
      // Each cell's text, as its lines draw it: the characters past the cell's right edge, which its overflow hides.
      const past = await target.locator('.pk-table').evaluate(table =>
        [...table.querySelectorAll('.pk-table-row:not(.pk-table-head) > .pk-table-cell')].flatMap(cell => {
          const right = cell.getBoundingClientRect().right
          const range = document.createRange()
          range.selectNodeContents(cell)
          return [...range.getClientRects()].some(rect => rect.width > 0 && rect.right > right + 0.5) ? [cell.textContent] : []
        }),
      )
      const label = `${width}px ${JSON.stringify(mode)}`
      expect(past, label).toEqual([])
      // Nothing runs under the Change column pinned at the frame's right edge (the renderer checks' `covered`): the table
      // fits its frame.
      expect(await probeOn(target, 'covered'), label).toEqual([])
      const overflow = await target.locator('.pk-table-scroll').evaluate(scroll => scroll.scrollWidth - scroll.clientWidth)
      expect(overflow, label).toBeLessThanOrEqual(1)
      expect(await probeOn(target, 'clipping'), label).toEqual([])
    }
  }
})

test('a first column that wraps wraps a long change too, each pill inside its cell', async ({page: target}) => {
  await target.setContent(await tablePage())
  for (const width of [1280, 390]) {
    await target.setViewportSize({width, height: 900})
    await target.evaluate(() => globalThis.showTable({diff: true, progress: 1, emphasis: 1, headed: true}))
    const change = target.locator('.pk-table-first .pk-value-change').first()
    await expect(change).toBeVisible()
    const measured = await change.evaluate(element => {
      const cell = element.closest('.pk-table-cell')?.getBoundingClientRect()
      const pills = [...element.querySelectorAll('.pk-change-pill')].map(pill => pill.getBoundingClientRect())
      return {
        wraps: getComputedStyle(element).flexWrap,
        outside: pills.filter(pill => cell !== undefined && pill.right > cell.right + 0.5).length,
        lines: new Set(pills.map(pill => Math.round(pill.top))).size,
      }
    })
    expect(measured, `${width}px`).toMatchObject({wraps: 'wrap', outside: 0})
    // Too long for one line beside each other at the column's least width: the new value takes a line of its own.
    if (width === 390) expect(measured.lines, `${width}px`).toBe(2)
  }
})
