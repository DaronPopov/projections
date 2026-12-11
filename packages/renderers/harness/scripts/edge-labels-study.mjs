// Edge labels design study (#739): draws scenarios in diff mode with each edge-label option, and scrubs one comparison
// to check that labels fade with their relationships and stay on their routes. Images go outside the repository.
//
// node scripts/edge-labels-study.mjs grid --out DIR
// node scripts/edge-labels-study.mjs scrub --out DIR [--scenario graph/aspire-frontend] [--variant s3-p1] [--width 1280]
import {mkdirSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {parseArgs} from 'node:util'
import {chromium} from '@playwright/test'
import {openStage, startInspector} from '@githubnext/projections-renderer-testing/playwright'
import {cli, inspectorArguments} from './inspector.mjs'

const scopes = {s1: 'minimal', s2: 'needed', s3: 'comparisons'}
const parallels = {p1: 'one', p2: 'each'}
const fallbacks = {fa: 'marker', fb: 'tooltip'}

/**
 * A variant's name as the study's options: `off`, or `s2-p1` with optional tokens: a fallback (`fa` markers, the
 * default, or `fb`), and `api` for the kinds' declared labels of the proposed `aspire/v0` vocabulary, standing in for
 * the extraction declaring it.
 */
function studyOf(variant) {
  if (variant === 'off') return {scope: 'off'}
  const [scope, parallel, ...tokens] = variant.split('-')
  return {
    scope: scopes[scope],
    parallel: parallels[parallel],
    fallback: fallbacks[tokens.find(token => token in fallbacks) ?? 'fa'],
    ...(tokens.includes('api') ? {vocabularies: ['aspire/v0']} : {}),
  }
}

// `--set vocabulary`: today's word labels beside the vocabulary's declared ones, and a change in each.
const vocabularyGrid = {'graph/aspire-frontend': ['s1-p1', 's1-p1-api', 's3-p1', 's3-p1-api']}
const grid = {
  'graph/aspire-frontend': ['off', 's1-p1', 's1-p2', 's2-p1', 's2-p2', 's3-p1', 's3-p2', 's3-p2-fb'],
  'dependency-injection/orders': ['off', 's2-p1', 's3-p1', 's3-p1-fb'],
  'github-actions/pipeline': ['off', 's2-p1', 's3-p1', 's3-p1-fb'],
}
const widths = [1280, 390]
const themes = ['light', 'dark']

/** The labels drawn in the renderer's document: how many pills and markers, and the key's text. */
async function labelStats(stage) {
  return stage.frame.locator('body').evaluate(() => ({
    pills: document.querySelectorAll('[data-edge-label-shape="pill"]').length,
    markers: document.querySelectorAll('[data-edge-label-shape="marker"]').length,
    texts: [...document.querySelectorAll('[data-edge-label-of]')].map(label => label.querySelector('title')?.textContent ?? ''),
    key: document.querySelector('.pk-edge-label-key')?.textContent ?? '',
  }))
}

async function open(browser, inspector, {scenario, variant, width, theme, mode = 'diff', progress = 1}) {
  const context = await browser.newContext({deviceScaleFactor: 2, reducedMotion: 'no-preference'})
  await context.addInitScript(study => {
    globalThis.projectionsEdgeLabels = study
  }, studyOf(variant))
  const page = await context.newPage()
  await page.setViewportSize({width: width + 40, height: 900})
  const stage = await openStage(page, inspector, {scenario, width, colorMode: theme, progress, comparisonMode: mode})
  await stage.measure('settle')
  return {context, stage}
}

async function drawGrid(browser, inspector, out, set = grid) {
  const stats = {}
  for (const [scenario, variants] of Object.entries(set)) {
    for (const variant of variants) {
      for (const width of widths) {
        for (const theme of themes) {
          const file = join(out, scenario.replace('/', '__'), `${variant}-${width}-${theme}.png`)
          mkdirSync(join(out, scenario.replace('/', '__')), {recursive: true})
          const {context, stage} = await open(browser, inspector, {scenario, variant, width, theme})
          try {
            writeFileSync(file, await stage.iframe.screenshot({animations: 'disabled', caret: 'hide'}))
            stats[`${scenario} ${variant} ${width} ${theme}`] = await labelStats(stage)
          } finally {
            await context.close()
          }
          process.stderr.write(`${file}\n`)
        }
      }
    }
  }
  writeFileSync(join(out, 'stats.json'), JSON.stringify(stats, null, 2))
}

/**
 * Per frame: each label's opacity against its relationship's, the label's centre's distance from its relationship's
 * drawn line, and whether its box overlaps a card's.
 */
function frameCheck() {
  const box = element => element.getBoundingClientRect()
  const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
  const cards = [...document.querySelectorAll('[data-projections-surface="card"]')].map(box)
  return [...document.querySelectorAll('[data-edge-label-of]')].map(label => {
    const key = label.getAttribute('data-edge-label-of')
    const link = document.querySelector(`.graph-link[data-edge-key="${CSS.escape(key)}"]`)
    const line = link?.querySelector('.graph-edge')
    const [cx, cy] = label.getAttribute('data-edge-label-centre').split(',').map(Number)
    let distance = Number.POSITIVE_INFINITY
    if (line) {
      const length = line.getTotalLength()
      for (let at = 0; at <= length; at += 0.5) {
        const point = line.getPointAtLength(at)
        distance = Math.min(distance, Math.hypot(point.x - cx, point.y - cy))
      }
    }
    const back = box(label.querySelector('rect'))
    return {
      key,
      shape: label.getAttribute('data-edge-label-shape'),
      labelOpacity: Number(label.getAttribute('opacity')),
      edgeOpacity: link ? Number(link.getAttribute('opacity')) : null,
      distance,
      overCard: cards.some(card => overlaps(back, card)),
      x: cx,
      y: cy,
    }
  })
}

async function scrub(browser, inspector, out, {scenario, variant, width, theme, strip: window}) {
  const {context, stage} = await open(browser, inspector, {scenario, variant, width, theme, mode: 'animated', progress: 0})
  const steps = Array.from({length: 101}, (_, index) => index / 100)
  const frames = []
  // Every tenth, and every frame of the window `--strip` names (`0.3-0.5`), where structure changes.
  const [from, to] = (window ?? '').split('-').map(Number)
  const strip = new Set(steps.filter(progress => Math.round(progress * 100) % 10 === 0 || (progress >= from && progress <= to)))
  mkdirSync(join(out, 'scrub'), {recursive: true})
  try {
    for (const [direction, order] of [
      ['forward', steps],
      ['backward', steps.toReversed()],
    ]) {
      await stage.scrub(order, async progress => {
        const labels = await stage.frame.locator('body').evaluate(frameCheck)
        frames.push({direction, progress, labels})
        if (direction === 'forward' && strip.has(progress)) {
          const name = `${String(Math.round(progress * 100)).padStart(3, '0')}.png`
          writeFileSync(join(out, 'scrub', name), await stage.iframe.screenshot({animations: 'disabled', caret: 'hide'}))
        }
      })
    }
  } finally {
    await context.close()
  }
  const failures = frames.flatMap(frame =>
    frame.labels
      .filter(label => label.labelOpacity !== label.edgeOpacity || label.distance > 1 || label.overCard)
      .map(label => ({direction: frame.direction, progress: frame.progress, ...label})),
  )
  // A label jumps when its centre moves far between consecutive frames of one direction.
  const jumps = []
  for (const direction of ['forward', 'backward']) {
    const run = frames.filter(frame => frame.direction === direction)
    for (let index = 1; index < run.length; index++) {
      for (const label of run[index].labels) {
        const before = run[index - 1].labels.find(other => other.key === label.key)
        if (before && Math.hypot(before.x - label.x, before.y - label.y) > 12) {
          jumps.push({direction, from: run[index - 1].progress, to: run[index].progress, key: label.key})
        }
      }
    }
  }
  // A label changes shape, or leaves and comes back while its relationship is drawn, between consecutive frames.
  const flips = []
  for (const direction of ['forward', 'backward']) {
    const run = frames.filter(frame => frame.direction === direction)
    const keys = new Set(run.flatMap(frame => frame.labels.map(label => label.key)))
    for (const key of keys) {
      const shapes = run.map(frame => frame.labels.find(label => label.key === key)?.shape ?? '-')
      const changes = shapes.filter((shape, index) => index && shape !== shapes[index - 1]).length
      if (changes) flips.push({direction, key, changes, shapes: shapes.join('').replaceAll('pill', 'P').replaceAll('marker', 'M')})
    }
  }
  // Both directions draw the same frame at each progress.
  const mismatched = steps.filter(progress => {
    const [a, b] = ['forward', 'backward'].map(direction => frames.find(f => f.direction === direction && f.progress === progress))
    return JSON.stringify(a.labels) !== JSON.stringify(b.labels)
  })
  const summary = {scenario, variant, width, theme, frames: frames.length, failures, jumps, flips, mismatched}
  writeFileSync(join(out, 'scrub.json'), JSON.stringify({summary, frames}, null, 2))
  process.stderr.write(
    `${frames.length} frames, ${failures.length} failures, ${jumps.length} jumps, ${flips.length} flips, ${mismatched.length} mismatched\n`,
  )
}

const {positionals, values} = parseArgs({
  allowPositionals: true,
  options: {
    out: {type: 'string'},
    scenario: {type: 'string', default: 'graph/aspire-frontend'},
    variant: {type: 'string', default: 's3-p1'},
    width: {type: 'string', default: '1280'},
    theme: {type: 'string', default: 'light'},
    strip: {type: 'string'},
    set: {type: 'string'},
  },
})
const {fixtures, bundles} = inspectorArguments()
const inspector = await startInspector({cli, fixtures, renderers: bundles})
const browser = await chromium.launch()
try {
  if (positionals[0] === 'scrub') {
    await scrub(browser, inspector, values.out, {...values, width: Number(values.width)})
  } else await drawGrid(browser, inspector, values.out, values.set === 'vocabulary' ? vocabularyGrid : grid)
} finally {
  await browser.close()
  await inspector.close()
}
