import {readFileSync} from 'node:fs'
import {expect, test} from '@playwright/test'
import type {Comparison, Extraction, Relationship} from '@githubnext/projections-schemas'
import {presentComparison} from '@githubnext/projections-renderer-sdk/presentation'
import {openStage} from '@githubnext/projections-renderer-testing/playwright'
import {harnessInspector} from '@githubnext/projections-renderer-harness/playwright'
import {scenarios} from './scenarios.js'

/**
 * Every relationship a graph renderer draws has a path of its own: a line outside the two cards it joins, touching
 * them only at their faces and passing through no other card, with its arrowhead on its target. Cycles included: a back edge goes round the layers and a self-loop arcs
 * beside its card (the kit's `routeCycles`). In diff mode and at both ends of a comparison, every relationship of the
 * revision shown whose cards are drawn is drawn; frame by frame through a comparison with cycles, forward and back,
 * every relationship drawn keeps its path while it comes and goes with its cards.
 */
const graphs = scenarios.filter(({key}) => key.startsWith('graph/'))
/**
 * The presentations that draw an extraction's relationships as they are. The dependencies presentation draws its own
 * collapsed view of the document (direct dependencies, each package once), so only its drawn routes are checked.
 */
const listed: unknown = JSON.parse(readFileSync(new URL('../../graph/scenarios.json', import.meta.url), 'utf8'))
function presented(scenario: unknown): string[] {
  if (!(typeof scenario === 'object' && scenario !== null && 'id' in scenario && typeof scenario.id === 'string')) return []
  return 'renderer' in scenario && scenario.renderer === 'dependencies' ? [] : [`graph/${scenario.id}`]
}
const verbatim = new Set(
  typeof listed === 'object' && listed !== null && 'scenarios' in listed && Array.isArray(listed.scenarios)
    ? listed.scenarios.flatMap(presented)
    : [],
)

interface Link {
  id: string
  from: string
  to: string
}

/** Relationships among `expected` whose cards are drawn but that aren't, and drawn ones with no path of their own. */
function unpathed(body: HTMLElement, expected: readonly Link[]): string[] {
  const failures: string[] = []
  const shown = (element: Element) => {
    let opacity = 1
    // An SVG element's opacity attribute is a presentation attribute: its computed opacity already holds it.
    for (let node: Element | null = element; node; node = node.parentElement) opacity *= Number(getComputedStyle(node).opacity)
    return opacity
  }
  const cards = new Map<string, DOMRect>()
  for (const card of body.querySelectorAll('.graph-node[data-entity-id]:not(.graph-group)')) {
    if (shown(card) > 0.05) cards.set(card.getAttribute('data-entity-id') ?? '', card.getBoundingClientRect())
  }
  const inside = (point: DOMPoint, rect: DOMRect, inset: number) =>
    point.x > rect.left + inset && point.x < rect.right - inset && point.y > rect.top + inset && point.y < rect.bottom - inset
  const links = [...body.querySelectorAll<SVGGElement>('.graph-link[data-entity-id]')].filter(link => shown(link) > 0.05)
  for (const link of links) {
    const id = link.getAttribute('data-entity-id') ?? '',
      from = link.getAttribute('data-from') ?? '',
      to = link.getAttribute('data-to') ?? ''
    const path = link.querySelector<SVGPathElement>('.graph-edge')
    const matrix = path?.getScreenCTM()
    // A relationship of a block's card leaves or enters the block's tray (see `GraphLayout.blocks`).
    const end = (card: string, block: string | null) =>
      block ? body.querySelector(`[data-graph-block="${CSS.escape(block)}"] .graph-block-tray`)?.getBoundingClientRect() : cards.get(card)
    const source = end(from, link.getAttribute('data-from-block')),
      target = end(to, link.getAttribute('data-to-block'))
    // A relationship whose cards aren't drawn isn't measured; one whose cards are has a line to measure.
    if (!source || !target) continue
    if (!path || !matrix) {
      failures.push(`${id}: drawn between ${from} and ${to} with no line`)
      continue
    }
    const length = path.getTotalLength()
    const samples = Array.from({length: Math.ceil(length / 2) + 1}, (_, index) =>
      path.getPointAtLength(Math.min(length, index * 2)).matrixTransform(matrix),
    )
    // How much of the line lies outside the cards it joins: none, and it is drawn under them (or not at all).
    const outside = samples.filter(point => !inside(point, source, 1) && !inside(point, target, 1)).length * 2
    if (outside < 4) failures.push(`${id}: no path outside ${from} and ${to} (${Math.round(length)}px long)`)
    // It touches the faces of the cards it joins, and never runs through them (a self-loop drawn through its card).
    for (const [card, rect] of new Map([
      [from, source],
      [to, target],
    ])) {
      const within = samples.filter(point => inside(point, rect, 2)).length * 2
      if (within >= 4) failures.push(`${id}: its path runs ${within}px through ${card}`)
    }
    for (const [other, rect] of cards) {
      if (other === from || other === to || inside(new DOMPoint(rect.x + rect.width / 2, rect.y + rect.height / 2), source, 0)) continue
      if (inside(new DOMPoint(rect.x + rect.width / 2, rect.y + rect.height / 2), target, 0)) continue
      if (samples.some(point => inside(point, rect, 2))) failures.push(`${id}: its path runs through ${other}`)
    }
    const [x, y] = (link.getAttribute('data-end') ?? '').split(',').map(Number)
    const tip = new DOMPoint(x, y).matrixTransform(matrix)
    if (!(tip.x >= target.left - 2 && tip.x <= target.right + 2 && tip.y >= target.top - 2 && tip.y <= target.bottom + 2)) {
      failures.push(`${id}: its arrowhead is off ${to}`)
    }
  }
  // A rewired relationship is drawn twice under one ID, once between each revision's cards: each counts on its own.
  const key = (id: string, from: string, to: string) => `${id}\u0000${from}\u0000${to}`
  const drawn = new Set(
    links.map(link =>
      key(link.getAttribute('data-entity-id') ?? '', link.getAttribute('data-from') ?? '', link.getAttribute('data-to') ?? ''),
    ),
  )
  for (const link of expected) {
    if (cards.has(link.from) && cards.has(link.to) && !drawn.has(key(link.id, link.from, link.to))) {
      failures.push(`${link.id}: not drawn between ${link.from} and ${link.to}`)
    }
  }
  return failures
}

const links = (relationships: readonly Relationship[]): Link[] => relationships.map(({id, from, to}) => ({id, from, to}))

/**
 * The links a comparison draws on `sides`: each relationship row on each side it has, between the rows that side's
 * cards are drawn as (the SDK's `presentComparison`), as the canvas draws them: a renamed card is one row, a rewired
 * relationship one route between each revision's cards.
 */
function rowLinks(before: Extraction, after: Extraction, comparison: Comparison, sides: readonly ('before' | 'after')[]): Link[] {
  const rows = presentComparison(before, after, comparison)
  const entityRow = {before: new Map<string, string>(), after: new Map<string, string>()}
  for (const row of rows.entities) {
    if (row.before) entityRow.before.set(row.before.id, row.id)
    if (row.after) entityRow.after.set(row.after.id, row.id)
  }
  return rows.relationships.flatMap(row =>
    sides.flatMap(side => {
      const item = row[side]
      const from = item && entityRow[side].get(item.from),
        to = item && entityRow[side].get(item.to)
      return from && to ? [{id: row.id, from, to}] : []
    }),
  )
}

for (const {key} of graphs) {
  test(`${key}: every relationship between drawn cards is drawn, with a path of its own`, async ({page}, info) => {
    test.skip(info.project.name !== 'chromium-desktop', 'Routes are laid out alike in every engine and at every width.')
    const stage = await openStage(page, harnessInspector(), {scenario: key, progress: 1, comparisonMode: 'diff'})
    const {subject} = stage
    const all = (relationships: readonly Relationship[]) => (verbatim.has(key) ? links(relationships) : [])
    const check = async (expected: readonly Link[], where: string) => {
      await stage.measure('settle')
      expect(await stage.frame.locator('body').evaluate(unpathed, expected), where).toEqual([])
    }
    if (subject.mode === 'extraction') {
      await check(all(subject.extraction.relationships), 'the extraction')
      return
    }
    const rows = (sides: readonly ('before' | 'after')[]) =>
      verbatim.has(key) ? rowLinks(subject.before, subject.after, subject.comparison, sides) : []
    await check(rows(['before', 'after']), 'the diff')
    for (const [progress, side] of [
      [0, 'before'],
      [1, 'after'],
    ] as const) {
      const ends = await openStage(page, harnessInspector(), {scenario: key, progress, comparisonMode: 'animated'})
      await ends.measure('settle')
      expect(await ends.frame.locator('body').evaluate(unpathed, rows([side])), `at ${progress}`).toEqual([])
    }
  })
}

test('graph/cycles: frame by frame, forward and back, every relationship drawn keeps a path of its own', async ({page}, info) => {
  test.skip(info.project.name !== 'chromium-desktop', 'Routes are laid out alike in every engine and at every width.')
  const stage = await openStage(page, harnessInspector(), {scenario: 'graph/cycles', progress: 0, comparisonMode: 'animated'})
  const progresses = Array.from({length: 51}, (_, index) => index / 50)
  const failures: string[] = []
  for (const travel of [progresses, progresses.toReversed()]) {
    await stage.scrub(travel, async progress => {
      for (const failure of await stage.frame.locator('body').evaluate(unpathed, [])) failures.push(`at ${progress}: ${failure}`)
    })
  }
  expect(failures).toEqual([])
})

test('the check finds a relationship with no path of its own, one not drawn, and a rewired one drawn only once', async ({page}, info) => {
  test.skip(info.project.name !== 'chromium-desktop', 'The check reads the drawing alike in every engine.')
  const stage = await openStage(page, harnessInspector(), {scenario: 'graph/cycles', progress: 1, comparisonMode: 'diff'})
  await stage.measure('settle')
  const body = stage.frame.locator('body')
  expect(await body.evaluate(unpathed, [])).toEqual([])
  // A self-loop drawn as the bare arrowhead it once was, its line collapsed into its card, and a back edge left out.
  await body.evaluate(element => {
    const line = element.querySelector('.graph-link[data-entity-id="store->store"] .graph-edge')
    const [, x = '0', y = '0'] = /^M\s*(-?[\d.]+)[ ,](-?[\d.]+)/u.exec(line?.getAttribute('d') ?? '') ?? []
    line?.setAttribute('d', `M${x},${y} L${Number(x) - 20},${y}`)
    element.querySelector('.graph-link[data-entity-id="sessions->auth"]')?.removeAttribute('data-entity-id')
  })
  // A rewired relationship (one ID, a route between each revision's cards) with only one of its routes drawn.
  const found = await body.evaluate(unpathed, [
    {id: 'sessions->auth', from: 'sessions', to: 'auth'},
    {id: 'gateway->auth', from: 'gateway', to: 'auth'},
    {id: 'gateway->auth', from: 'gateway', to: 'store'},
  ])
  expect(found).toEqual([
    expect.stringMatching(/^store->store: no path outside store and store/u),
    expect.stringMatching(/^store->store: its path runs \d+px through store$/u),
    'sessions->auth: not drawn between sessions and auth',
    'gateway->auth: not drawn between gateway and store',
  ])
})
