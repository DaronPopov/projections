import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {cardBorderOutset, stepEmphasis} from '@githubnext/projections-renderer-kit'
// `npm test` compiles src/ (without the browser entry) to this cache directory first.
import {createBandDiff, createBandTransition} from '../node_modules/.cache/test/band-frames.js'
import {diLayoutOf, isCaptive, layoutControl} from '../node_modules/.cache/test/lifetime-bands.js'
import {DependencyInjectionRenderer} from '../node_modules/.cache/test/renderer.js'
import {diMetrics} from '../node_modules/.cache/test/geometry.js'
import {captiveBeat, captiveBeatSlots} from '../node_modules/.cache/test/constants.js'
import {diStepSlots} from '../node_modules/.cache/test/step-slots.js'
import {dependencyInjectionFacts} from '../node_modules/.cache/test/summary.js'
import {compared, extractionModel, scheduleSteps, stepEnds} from './engine.mjs'
import {loadPair} from './fixtures.mjs'
import {checkTransitionFrame} from './invariants.mjs'

// The lifetime bands (the Layout setting's `lifetimes`) on the Shop extractions of fixtures/sources.
const load = name => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'))
const service = name => `service:Shop:Shop.${name}:unkeyed`
const pair = async (before, after) => (await compared(load(before), load(after))).model
const noop = () => undefined
const bands = {layout: 'lifetimes'}

const inside = (point, box) => point.x > box.x && point.x < box.x + box.width && point.y > box.y && point.y < box.y + box.height
/** Points along an axis-aligned path's runs, every few units: its `M` and `L` points and its corners' arcs' ends. */
function pathPoints(d) {
  const points = [...d.matchAll(/(?:[ML]\s*|A[\d.,\s]+?\s)(-?[\d.]+),(-?[\d.]+)(?=\s|$)/gu)].map(([, x, y]) => ({
    x: Number(x),
    y: Number(y),
  }))
  return points.flatMap((point, index) => {
    const next = points[index + 1]
    if (!next) return [point]
    const steps = Math.max(1, Math.ceil(Math.hypot(next.x - point.x, next.y - point.y) / 4))
    return Array.from({length: steps}, (_, step) => ({
      x: point.x + ((next.x - point.x) * step) / steps,
      y: point.y + ((next.y - point.y) * step) / steps,
    }))
  })
}

test('only a singleton holding a scoped service is captive: a transient takes its holder’s lifetime, and a scoped proxy resolves per call', () => {
  const unit = (lifetime, proxied) => ({lifetime, ...(proxied ? {proxied} : {})})
  assert.equal(isCaptive(unit('singleton'), unit('scoped')), true)
  assert.equal(isCaptive(unit('scoped'), unit('transient')), false, 'a longer-lived holder of a transient keeps it, as it should')
  assert.equal(isCaptive(unit('singleton'), unit('transient')), false)
  assert.equal(isCaptive(unit('transient'), unit('scoped')), false)
  assert.equal(isCaptive(unit('scoped'), unit('scoped')), false)
  assert.equal(isCaptive(unit('singleton'), unit('scoped', true)), false)
})

test('the composition stays the default: only the Layout setting’s lifetime bands switch to them', () => {
  assert.equal(layoutControl.default, 'composition')
  for (const controls of [undefined, {}, {layout: 'composition'}, {layout: 'other'}, {zoom: 100}]) {
    assert.equal(diLayoutOf(controls), 'composition')
  }
  assert.equal(diLayoutOf(bands), 'lifetimes')
})

test('each card sits in its lifetime’s band, in a column by how deep the composition resolves it', async () => {
  const {scene} = createBandTransition(await pair('shop', 'shop-captive'))
  const {layout} = scene
  assert.deepEqual(
    layout.bands.map(band => band.lifetime),
    ['singleton', 'scoped', 'transient'],
  )
  const band = lifetime => layout.bands.find(item => item.lifetime === lifetime)
  const within = (box, lifetime) => box.y >= band(lifetime).contentTop && box.y + box.height <= band(lifetime).contentBottom
  assert.ok(within(scene.box(service('OrdersController'), 'after'), 'transient'))
  assert.ok(within(scene.box(service('ShopDbContext'), 'after'), 'scoped'))
  // Columns follow depth: the controller, then what it injects, and the context last.
  const x = name => scene.box(service(name), 'after').x
  assert.ok(x('OrdersController') < x('IPricingService'))
  assert.ok(x('IPricingService') < x('IOrderRepository'))
  assert.ok(x('IOrderRepository') < x('ShopDbContext'))
})

test('a card whose lifetime changed has a slot in each band, straight above the other, and travels only where no card is between', async () => {
  const {scene} = createBandTransition(await pair('shop', 'shop-captive'))
  assert.deepEqual([...scene.moved].toSorted(), [service('IEmailSender'), service('IPricingService')])
  // PricingService moves up a band; the email sender, from transient to singleton, would pass the scoped band's cards.
  assert.deepEqual([...scene.travels], [service('IPricingService')])
  for (const id of scene.travels) {
    const [from, to] = [scene.box(id, 'before'), scene.box(id, 'after')]
    assert.equal(from.x, to.x, `${id} moves straight up`)
    assert.ok(to.y < from.y, `${id} moves up to the singleton band`)
    const between = {x: from.x, y: to.y, width: from.width, height: from.y + from.height - to.y}
    for (const [other, slot] of scene.layout.slots) {
      if (other === id) continue
      for (const box of [slot.before, slot.after].filter(Boolean)) {
        assert.ok(!inside({x: box.x + box.width / 2, y: box.y + box.height / 2}, between), `${other} sits in ${id}'s way`)
      }
    }
  }
})

test('every arrow runs clear of the cards it doesn’t join, and its head stops at its target’s left side', async () => {
  for (const [before, after] of [
    ['shop', 'shop-captive'],
    ['shop', 'shop-keyed'],
    ['large', 'large-changed'],
  ]) {
    const model = await pair(before, after)
    const transition = createBandTransition(model, scheduleSteps(model))
    for (const progress of [0, 0.5, 1]) {
      const frame = transition(progress)
      const boxes = new Map(
        frame.units.map(unit => [
          unit.id,
          {x: unit.x - 132, y: unit.y - transition.base.height / 2, width: 264, height: transition.base.height},
        ]),
      )
      for (const link of frame.links) {
        const route = frame.routes.get(link.key)
        const target = boxes.get(link.toId)
        assert.ok(Math.abs(route.end.x - (target.x - cardBorderOutset())) < 0.01, `${link.key} ends at its target's left side`)
        assert.ok(route.end.y > target.y && route.end.y < target.y + target.height, `${link.key} arrives on its target's side`)
        for (const [id, box] of boxes) {
          if (id === link.fromId || id === link.toId) continue
          const through = pathPoints(route.d).find(point => inside(point, box))
          assert.equal(through, undefined, `${before}→${after} at ${progress}: ${link.key} runs through ${id}`)
        }
      }
    }
  }
})

test('the captive dependency is the one red arrow: it turns captive as PricingService arrives in the singleton band', async () => {
  const model = await pair('shop', 'shop-captive')
  const transition = createBandTransition(model, scheduleSteps(model))
  assert.equal(transition.captive, true)
  const captive = progress => [...transition(progress).captive].filter(([, strength]) => strength > 0)
  assert.deepEqual(captive(0), [])
  const after = captive(1)
  assert.equal(after.length, 1)
  const [[key, strength]] = after
  const link = transition(1).links.find(item => item.key === key)
  assert.deepEqual([link.fromId, link.toId, strength], [service('IPricingService'), service('ShopDbContext'), 1])
  // Fixed the other way: captive at Before, released at After.
  const fixed = createBandTransition(await pair('shop-captive', 'shop'))
  assert.equal([...fixed(0).captive.values()].filter(value => value > 0).length, 1)
  assert.equal([...fixed(1).captive.values()].filter(value => value > 0).length, 0)
  // A request-scoped proxy (Spring's) is resolved per call, so its singleton holder isn't captive.
  const spring = loadPair('spring-orders')
  assert.equal(createBandTransition((await compared(spring.before, spring.after)).model).captive, false)
})

/** The model's order with the bands' step slots (`diStepSlots`), as the shell schedules it. */
function slotted(model, controls = bands) {
  const apply = (steps, travel) => {
    const slots = diStepSlots(steps, {model, controls, travel})
    return steps.map((step, index) => (slots[index] === undefined ? step : {...step, slots: slots[index]}))
  }
  return {
    steps: apply(model.steps, 1),
    reverse: model.reverse,
    ...(model.reverseSteps ? {reverseSteps: apply(model.reverseSteps, -1)} : {}),
  }
}

test('in the bands a step they draw nothing for takes no time, and one whose move makes a dependency captive is a longer beat', async () => {
  const model = await pair('shop', 'shop-captive')
  // SmtpEmailSender's removal is a step of its own, but its card swaps to SendGrid in the last step: nothing to draw.
  assert.deepEqual(diStepSlots(model.steps, {model, controls: bands, travel: 1}), [0, captiveBeatSlots, undefined, undefined])
  assert.ok(model.steps[1].entities.includes(`${service('IPricingService')}:registration:0`))
  // The composition keeps one slot per step, as it always has.
  for (const controls of [{}, {layout: 'composition'}]) assert.deepEqual(diStepSlots(model.steps, {model, controls, travel: 1}), [])
  // Releasing it is a beat too.
  const fixed = await pair('shop-captive', 'shop')
  assert.equal(diStepSlots(fixed.steps, {model: fixed, controls: bands, travel: 1}).filter(slots => slots === captiveBeatSlots).length, 1)
  // The empty step has no step end or slot, so playback never stops or spends time on it.
  for (const direction of [1, -1]) {
    const schedule = scheduleSteps(slotted(model), direction)
    assert.equal(stepEnds(schedule, direction).length, 3)
    assert.deepEqual([schedule[0].radius, schedule[0].hold], [0, 0])
  }
})

test('a captive beat: PricingService travels to the singleton band and lands, then its arrow to the DbContext turns captive', async () => {
  const model = await pair('shop', 'shop-captive')
  const pricing = service('IPricingService')
  for (const direction of [1, -1]) {
    const schedule = scheduleSteps(slotted(model), direction)
    const transition = createBandTransition(model, schedule)
    const beat = schedule.find(step => step.slots === captiveBeatSlots)
    const at = local => beat.time - beat.radius + local * 2 * beat.radius
    const state = progress => {
      const frame = transition(progress)
      const key = frame.links.find(link => link.fromId === pricing && link.toId === service('ShopDbContext')).key
      return {y: frame.units.find(unit => unit.id === pricing).y, captive: frame.captive.get(key) ?? 0}
    }
    const [start, end] = [state(0), state(1)]
    assert.ok(end.y < start.y, 'it moves up a band')
    assert.deepEqual([start.captive, end.captive], [0, 1])
    let previous = start
    for (let step = 0; step <= 100; step++) {
      const local = step / 100
      const now = state(at(local))
      if (local <= captiveBeat.move) assert.equal(now.captive, 0, `not captive while it travels, at ${local}`)
      if (local >= captiveBeat.move) assert.equal(now.y, end.y, `landed at ${local}`)
      if (local <= captiveBeat.arrow[0]) assert.equal(now.captive, 0, `a moment landed before the arrow turns, at ${local}`)
      if (local >= captiveBeat.arrow[1]) assert.equal(now.captive, 1, `settled before the hold, at ${local}`)
      assert.ok(now.y <= previous.y + 1e-9 && now.captive >= previous.captive - 1e-9, `one way only, at ${local}`)
      previous = now
    }
    const turning = state(at((captiveBeat.arrow[0] + captiveBeat.arrow[1]) / 2)).captive
    assert.ok(turning > 0 && turning < 1, 'the arrow turns over its own part of the beat')
    // A longer step: the move alone takes about as long as a whole one-slot step's motion.
    const plain = schedule.find(step => step.slots === 1)
    assert.ok(2 * beat.radius * captiveBeat.move >= 2 * plain.radius * 0.9)
  }
})

test('a moving card carries its arrows: through its move, each starts at its right side and every frame is coherent, both ways', async () => {
  const model = await pair('shop', 'shop-captive')
  for (const direction of [1, -1]) {
    const transition = createBandTransition(model, scheduleSteps(model, direction))
    let previous
    for (let step = 0; step <= 200; step++) {
      const progress = step / 200
      const frame = transition(progress)
      assert.deepEqual(checkTransitionFrame(frame, {width: 264, height: transition.base.height}), [], `at ${progress}`)
      const pricing = frame.units.find(unit => unit.id === service('IPricingService'))
      for (const link of frame.links.filter(item => item.fromId === pricing.id)) {
        const {start} = frame.routes.get(link.key)
        const port = pricing.y - transition.base.height / 2 + Math.min(transition.base.height, diMetrics.body) / 2
        assert.ok(
          Math.abs(start.x - (pricing.x + diMetrics.width / 2)) < 0.01 && Math.abs(start.y - port) < 0.01,
          `${link.key} at ${progress}`,
        )
      }
      // The card only moves up, toward After whichever way the steps run, and never sideways.
      if (previous) {
        assert.equal(pricing.x, previous.x)
        assert.ok(pricing.y <= previous.y + 1e-9, `moves one way at ${progress}`)
      }
      previous = pricing
    }
  }
})

test('the bands draw a large container whole: crowded depths wrap into more columns and no cards overlap', async () => {
  const model = await pair('large', 'large-changed')
  const started = performance.now()
  const transition = createBandTransition(model, scheduleSteps(model))
  assert.ok(performance.now() - started < 5000, 'laid out and routed in seconds')
  const {layout} = transition.scene
  assert.ok(layout.columns.length > new Set(layout.depths).size, 'a crowded depth wraps')
  for (const progress of [0, 0.25, 0.5, 0.75, 1]) {
    assert.deepEqual(checkTransitionFrame(transition(progress), {width: 264, height: transition.base.height}), [], `at ${progress}`)
  }
  // BillingService moves up and holds its scoped repository and tenant context: two captive dependencies.
  assert.equal([...transition(1).captive.values()].filter(value => value === 1).length, 2)
})

test('the diff draws each card in its After band and an outline where a moved one was, removed links from there', async () => {
  const band = createBandDiff(await pair('shop', 'shop-captive'))
  assert.deepEqual(band.ghosts.map(ghost => ghost.id).toSorted(), [service('IEmailSender'), service('IPricingService')])
  const pricing = band.diff.units.find(unit => unit.id === service('IPricingService'))
  const singleton = band.scene.layout.bands.find(item => item.lifetime === 'singleton')
  assert.ok(pricing.y > singleton.contentTop && pricing.y < singleton.contentBottom)
  assert.equal([...band.captive.values()].filter(value => value > 0).length, 1)
})

test('in the bands the summary counts the captive dependencies After draws, as added where the change made them', async () => {
  const facts = (model, controls) => dependencyInjectionFacts({model, controls, init: {}, rendererName: 'dependency-injection'})
  const model = await pair('shop', 'shop-captive')
  assert.equal(
    facts(model, {}).find(fact => fact.id === 'captive'),
    undefined,
    'the composition states no such fact',
  )
  const captive = facts(model, bands).find(fact => fact.id === 'captive')
  assert.deepEqual([captive.count, captive.added, captive.noun.singular], [1, 1, 'captive dependency'])
  assert.ok(captive.ids.includes(service('IPricingService')))
  assert.equal(
    facts(await pair('shop-captive', 'shop'), bands).find(fact => fact.id === 'captive'),
    undefined,
  )
  const single = facts(extractionModel(load('shop-captive')), bands).find(fact => fact.id === 'captive')
  assert.deepEqual([single.count, single.added], [1, undefined], 'one revision has no changes')
})

test('the renderer draws the bands only when the Layout setting asks for them', async () => {
  const model = await pair('shop', 'shop-captive')
  const render = controls =>
    renderToStaticMarkup(
      createElement(DependencyInjectionRenderer, {
        init: {},
        model,
        comparing: true,
        progress: 1,
        highlighting: 0,
        direction: 1,
        schedule: scheduleSteps(model),
        rendererName: 'dependency-injection',
        selectedId: null,
        onSelect: noop,
        onOpen: noop,
        reportSteps: noop,
        controls,
        declareControls: noop,
        emphasis: stepEmphasis(scheduleSteps(model), 1, 0),
        onAction: () => noop,
        options: {},
        viewport: undefined,
        reducedMotion: false,
        locale: 'en-US',
      }),
    )
  const plain = render({})
  assert.doesNotMatch(plain, /di-band|data-layout/u)
  const banded = render(bands)
  assert.match(banded, /data-layout="lifetimes"/u)
  for (const name of ['Singleton', 'Scoped', 'Transient']) assert.match(banded, new RegExp(`class="di-band-name"[^>]*>${name}<`, 'u'))
  assert.match(banded, /captive: the singleton PricingService keeps one scoped ShopDbContext past its scope/u)
})
