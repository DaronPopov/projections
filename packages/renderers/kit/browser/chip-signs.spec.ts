import {mkdirSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {expect, test, type Page} from '@playwright/test'
import {build} from 'vite'
import type {Entity, Extraction} from '@githubnext/projections-schemas'
import {diffEmphasis} from '@githubnext/projections-renderer-sdk/presentation'
import {defaultThemeTokens} from '@githubnext/projections-renderer-sdk/protocol'
import {runChecks, type CheckDriver, type StageState, type StageSubject} from '@githubnext/projections-renderer-testing'
import {createNativeEngine} from '@githubnext/projections-engine/native'
import type {ChipList, ChipScene} from './chip-sign-page.js'

/**
 * A chip's sign grows in place (`Chip`'s `sign` as a number, `stepSigns`): at Before and After a changing chip is drawn
 * exactly as an unchanged one, with no sign and no room for one, and mid-change its sign grows on the progress clock,
 * sliding its neighbours along its line. The rows, lines and cards holding chips keep the size of their widest state
 * throughout. Two Hugo-like comparisons of template functions, drawn on the kit's own timeline: `rows`, the chip sign
 * example (a namespace whose functions are rows, a chip and a signature each; one function gives way to another), and
 * `lines`, namespaces as cards whose chips wrap, with functions added, removed and changed in several of them.
 */
const kit = fileURLToPath(new URL('../', import.meta.url))
const probeScript = fileURLToPath(new URL('../../testing/dist/probe.js', import.meta.url))
const engine = createNativeEngine()

const extraction = (entities: Entity[]): Extraction => ({protocolVersion: 0, schema: 'graph/v0', entities, relationships: []})
const fn = (namespace: string, name: string, signature: string): Entity => ({
  id: `function:${namespace}.${name}`,
  kind: 'function',
  label: `${namespace}.${name}`,
  data: {namespace, signature},
})

/** The chip sign example: `strings.Truncate` gives way to `strings.TruncateWords`; `strings.Join` stays. */
const example = {
  before: extraction([fn('strings', 'Join', '(values) string'), fn('strings', 'Truncate', '(text) string')]),
  after: extraction([fn('strings', 'Join', '(values) string'), fn('strings', 'TruncateWords', '(text) string')]),
}

const namespaces: Record<string, string[]> = {
  strings: ['Contains', 'FirstUpper', 'HasPrefix', 'Join', 'Replace', 'Split', 'Title', 'ToLower', 'ToUpper', 'Trim'],
  math: ['Add', 'Ceil', 'Floor', 'Max', 'Min', 'Mod', 'Sqrt'],
  collections: ['Apply', 'Delimit', 'Dictionary', 'First', 'In', 'Index', 'Seq', 'Shuffle', 'Sort', 'Where'],
  urls: ['AbsURL', 'Parse', 'RelURL'],
}
const shared = Object.entries(namespaces).flatMap(([namespace, names]) => names.map(name => fn(namespace, name, '(value) any')))
/** Hugo-like: functions arrive and leave across namespaces, and one changes its signature. */
const hugo = {
  before: extraction([
    ...shared,
    fn('strings', 'Truncate', '(text) string'),
    fn('math', 'Pow', '(base, exponent) float64'),
    fn('collections', 'Querify', '(values) string'),
  ]),
  after: extraction([
    ...shared,
    fn('strings', 'TruncateWords', '(text) string'),
    fn('math', 'Pow', '(base, exponent) any'),
    fn('math', 'Product', '(values) any'),
    fn('collections', 'D', '(seed, n, high) []int'),
    fn('urls', 'JoinPath', '(elements) string'),
  ]),
}

const scenes = [
  {scene: 'rows', ...example},
  {scene: 'lines', ...hugo},
] as const

let html: Promise<string> | undefined
/** The chip sign page: the kit's styles, the default light theme's tokens, and `chip-sign-page.ts` bundled. */
function chipPage() {
  html ??= (async () => {
    const built = await build({
      root: kit,
      configFile: false,
      logLevel: 'warn',
      define: {'process.env.NODE_ENV': '"production"'},
      build: {
        write: false,
        minify: true,
        cssCodeSplit: false,
        lib: {entry: 'browser/chip-sign-page.ts', formats: ['iife'], name: 'chipSignPage', fileName: () => 'chips.js'},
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
    // Cards as wide as their chips need, up to a limit, so a card that resized as a sign grew would show it.
    const page = `
      html, body { margin: 0; background: var(--projections-canvas, #fff); }
      .chip-cards { display: flex; flex-wrap: wrap; align-items: flex-start; gap: var(--projections-space-3); }
      .chip-cards > .pk-group { flex: 0 1 auto; max-width: 20rem; }
      .chip-fade { display: flex; }
      .chip-row { display: flex; align-items: center; gap: var(--projections-space-2); }
      .chip-signature { color: var(--muted); font-family: var(--font-mono); font-size: var(--projections-font-size-xs); }
      [data-scene='rows'] { width: max-content; }`
    return `<!doctype html><html><head><meta name="viewport" content="width=device-width"><style>:root{${variables}} ${css} ${page}</style></head><body><div id="root"></div><script>${script.replaceAll('</script', '<\\/script')}</script></body></html>`
  })()
  return html
}

async function open(target: Page) {
  await target.setContent(await chipPage())
  await target.addScriptTag({path: probeScript})
  // The bundled faces, loaded before the first chips are drawn, as `connectRenderer` loads them before a renderer lays
  // out its first text. `document.fonts.ready` isn't enough: a face starts loading only once laid-out text asks for it,
  // so before anything is laid out it resolves at once, and the first frame measured is laid out in a fallback face.
  await target.evaluate(async () => {
    const faces: FontFace[] = []
    document.fonts.forEach(face => {
      faces.push(face)
    })
    await Promise.all(faces.map(face => face.load()))
  })
}

/** Calls the checks' probe in the page: a top-level page is its own parent. */
async function probe<T>(target: Page, call: string): Promise<T> {
  const result = await target.evaluate(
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
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- The probe answers each call with what it measures.
  return result as T
}

const show = (target: Page, scene: ChipScene) => target.evaluate(shown => globalThis.showChips(shown), JSON.stringify(scene))

/** The renderer checks' driver over the page: it draws the scene's chips at whatever the checks present. */
function pageDriver(target: Page, scene: ChipScene['scene']): CheckDriver {
  let state: StageState
  let subject: Extract<StageSubject, {mode: 'comparison'}>
  let diff = false
  const draw = async (progress: number, highlighting: number | 'auto' | 'off' | undefined) => {
    const highlightingValue = () => {
      if (highlighting === 'off') return 0
      if (typeof highlighting === 'number') return highlighting
      return diff ? 1 : diffEmphasis(progress)
    }
    const value = highlightingValue()
    await show(target, {
      scene,
      before: subject.before,
      after: subject.after,
      comparison: subject.comparison,
      progress,
      highlighting: value,
      diff,
    })
    state = {
      status: 'ready',
      capabilities: {changeHighlighting: 'supported', comparisonModes: ['animated', 'diff']},
      progress,
      highlighting: value,
      direction: 1,
      rendered: progress,
      selection: null,
      selections: [],
      steps: [],
      controls: [],
      opened: [],
      errors: [],
      rejected: [],
    }
    return state
  }
  return {
    async load(loaded, options) {
      if (loaded.mode !== 'comparison') throw new Error('The chip page draws comparisons only')
      subject = loaded
      diff = options.comparisonMode === 'diff'
      return draw(options.progress, options.highlighting)
    },
    seek: (progress, options) => draw(progress, options?.highlighting),
    select: () => undefined,
    hover: () => undefined,
    state: () => state,
    measure: call => probe(target, call),
    compare: (before, after) => engine.compare(before, after),
    sleep: ms =>
      new Promise<void>(resolve => {
        setTimeout(resolve, ms)
      }),
  }
}

for (const {scene, before, after} of scenes) {
  test(`${scene}: the neutral-endpoints and stable-layout checks pass`, async ({page: target}) => {
    test.setTimeout(120_000)
    await open(target)
    const comparison = await engine.compare(before, after)
    const results = await runChecks(
      pageDriver(target, scene),
      {mode: 'comparison', before, after, comparison},
      {checks: ['neutral-endpoints', 'stable-layout']},
    )
    expect(results.map(result => `${result.id}: ${result.status} ${result.details.slice(0, 3).join(' ')}`)).toEqual([
      'neutral-endpoints: pass ',
      'stable-layout: pass ',
    ])
  })

  test(`${scene}: chips grow mid-change and nothing around them moves, scrubbed both ways`, async ({page: target}, info) => {
    test.setTimeout(120_000)
    await open(target)
    const comparison = await engine.compare(before, after)
    const at = (progress: number, highlighting = diffEmphasis(progress)) =>
      show(target, {scene, before, after, comparison, progress, highlighting})
    const read = () =>
      target.evaluate(() => {
        const box = (element: Element) => {
          const rect = element.getBoundingClientRect()
          // Exact: a container a fraction of a pixel off can snap its edge to another pixel.
          return [rect.left, rect.top, rect.width, rect.height].join(',')
        }
        const containers = [...document.querySelectorAll('.chip-stage, .chip-cards, .pk-group, .pk-chips, .chip-row')]
        const chips = [...document.querySelectorAll<HTMLElement>('.pk-chip')]
        return {
          containers: containers.map(element => `${element.className}: ${box(element)}`),
          // A chip keeps its line: its top and height, whatever its width.
          lines: chips.map(chip => {
            const rect = chip.getBoundingClientRect()
            return `${chip.dataset.entityId} ${rect.top} ${rect.height}`
          }),
          grown: chips.filter(chip => Number.parseFloat(chip.style.getPropertyValue('--projections-grow')) > 0.99).length,
          signs: [...document.querySelectorAll('.pk-chip-sign')].filter(sign => Number.parseFloat(getComputedStyle(sign).opacity) > 0.01)
            .length,
          widths: chips.map(chip => [chip.dataset.entityId ?? '', chip.getBoundingClientRect().width] as const),
        }
      })
    const steps = Array.from({length: 101}, (_, index) => index / 100)
    // The baseline, in the bundled faces `open` loaded.
    await at(0)
    const first = await read()
    let frames = 0,
      grown = 0
    const failures: string[] = []
    for (const progress of [...steps, ...steps.toReversed()]) {
      await at(progress)
      const frame = await read()
      frames++
      grown = Math.max(grown, frame.grown)
      if (frame.containers.join('|') !== first.containers.join('|')) {
        const moved = frame.containers.findIndex((box, index) => box !== first.containers[index])
        failures.push(`at ${progress}, ${first.containers[moved]} became ${frame.containers[moved]}`)
      }
      if (frame.lines.join('|') !== first.lines.join('|')) failures.push(`a chip changed line at ${progress}`)
      const shifts = await probe<string[]>(target, 'growth')
      if (shifts.length) failures.push(`at ${progress}: ${shifts[0]}`)
      if ((progress === 0 || progress === 1) && frame.signs) failures.push(`a sign is drawn at ${progress}`)
    }
    // At either endpoint a changing chip is as wide as an unchanged one: drawn unchanged (highlighting on), it is the same.
    for (const progress of [0, 1]) {
      await at(progress, 1)
      const drawn = new Map((await read()).widths)
      const revision = progress ? after : before
      await show(target, {
        scene,
        before: revision,
        after: revision,
        comparison: await engine.compare(revision, revision),
        progress,
        highlighting: 0,
      })
      for (const [id, width] of (await read()).widths) {
        const wide = drawn.get(id) ?? width
        if (Math.abs(wide - width) > 0.1) failures.push(`${id} is ${wide} wide at ${progress}, ${width} unchanged`)
      }
    }
    // One line for the run: the frames looked at, how many chips grew whole, and the first failures.
    console.log(
      `${info.project.name} ${scene}: ${frames} frames scrubbed 0→1→0 at 0.01, ${grown} chips grown whole at most, ${failures.length} failures`,
    )
    expect(failures.slice(0, 5)).toEqual([])
    expect(grown).toBeGreaterThan(0)
  })
}

const list = async (target: Page, shown: ChipList) => {
  await target.evaluate(json => globalThis.showList(json), JSON.stringify(shown))
  // A resize is measured again in the next frame (ResizeObserver).
  await target.evaluate(
    () =>
      new Promise<void>(resolve => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            resolve()
          })
        })
      }),
  )
}
const named = (names: string[], grow: number) => names.map(name => ({name, change: 'added' as const, grow}))

test('a chip list that gains a chip after it is measured draws every chip, on a line of its own if need be', async ({page: target}) => {
  await open(target)
  await list(target, {width: 260, chips: named(['strings.Join', 'strings.Split'], 0.5)})
  await list(target, {width: 260, chips: named(['strings.Join', 'strings.Split', 'strings.TruncateWords'], 0.5)})
  const boxes = await target.evaluate(() => {
    const within = document.querySelector('.pk-chips')?.getBoundingClientRect() ?? new DOMRect()
    return [...document.querySelectorAll('.pk-chip')].map(chip => {
      const box = chip.getBoundingClientRect()
      return box.width > 0 && box.left >= within.left && box.right <= within.right + 0.5 && box.bottom <= within.bottom + 0.5
    })
  })
  expect(boxes).toEqual([true, true, true])
})

test('a focused chip keeps its focus, and its element, when its list wraps anew', async ({page: target}) => {
  await open(target)
  const chips = named(['math.Add', 'math.Ceil', 'math.Floor', 'math.Max', 'math.Min', 'math.Mod'], 0.5)
  await list(target, {width: 600, chips})
  const top = () => target.locator('[data-entity-id="math.Min"]').evaluate(chip => chip.getBoundingClientRect().top)
  const before = await top()
  await target.locator('[data-entity-id="math.Min"]').focus()
  await target.locator('[data-entity-id="math.Min"]').evaluate(chip => chip.setAttribute('data-marked', ''))
  await list(target, {width: 180, chips})
  expect(await top()).toBeGreaterThan(before)
  // The same element, not a new one in its place: React would draw a new one without the mark.
  expect(await target.evaluate(() => document.activeElement?.hasAttribute('data-marked') ?? false)).toBe(true)
})

for (const alone of [false, true]) {
  test(`a growing chip no wider than its status tab keeps ${alone ? 'its row' : 'its list'} the same size`, async ({page: target}) => {
    await open(target)
    const chips = (grow: number): ChipList['chips'] => [
      {name: 'x', change: 'added', grow, status: true},
      {name: 'strings.Join', change: 'unchanged', grow: 0},
    ]
    const failures: string[] = []
    let first: string | undefined
    for (let step = 0; step <= 20; step++) {
      await list(target, {width: 'max-content', alone, chips: chips(step / 20)})
      const box = await target.evaluate(() => {
        const rect = document.querySelector('.chip-list')?.getBoundingClientRect() ?? new DOMRect()
        return `${rect.width}×${rect.height}`
      })
      first ??= box
      if (box !== first) failures.push(`at ${step / 20} the box is ${box}, not ${first}`)
      failures.push(...(await probe<string[]>(target, 'growth')))
    }
    expect(failures.slice(0, 3)).toEqual([])
  })
}

/** Writes the strips of each scene (0, 25, 50, 75 and 100%) to `CHIP_STRIPS`, a directory, when it is set. */
test('strips', async ({page: target}, info) => {
  const directory = process.env.CHIP_STRIPS
  test.skip(!directory, 'Set CHIP_STRIPS to a directory to write the strips.')
  if (!directory) return
  mkdirSync(directory, {recursive: true})
  await open(target)
  for (const {scene, before, after} of scenes) {
    const comparison = await engine.compare(before, after)
    for (const progress of [0, 0.25, 0.5, 0.75, 1]) {
      await show(target, {scene, before, after, comparison, progress, highlighting: diffEmphasis(progress)})
      await target.locator('.chip-stage').screenshot({path: `${directory}/${info.project.name}-${scene}-${Math.round(progress * 100)}.png`})
    }
  }
})
