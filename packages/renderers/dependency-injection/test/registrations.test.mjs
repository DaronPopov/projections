import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {stepEmphasis, stepWindows} from '@githubnext/projections-renderer-kit'
// `npm test` compiles src/ (without the browser entry) to this cache directory first.
import {
  implementationChange,
  matchRegistrations,
  nameBefore,
  registrationSlots,
  rowChangeParts,
} from '../node_modules/.cache/test/registrations.js'
import {rowFrames, transitionListing} from '../node_modules/.cache/test/listing-transition.js'
import {registrationsText} from '../node_modules/.cache/test/registration-text.js'
import {collectionNotes} from '../node_modules/.cache/test/collection.js'
import {createDiDiff, diListing, rowLifetime} from '../node_modules/.cache/test/diff-model.js'
import {unitFacets} from '../node_modules/.cache/test/facets.js'
import {unitStatusParts} from '../node_modules/.cache/test/diff.js'
import {createDiTransition} from '../node_modules/.cache/test/transition.js'
import {buildDiModel} from '../node_modules/.cache/test/model.js'
import {DependencyInjectionRenderer} from '../node_modules/.cache/test/renderer.js'
import {ListingCard, ListingDiffCard, serviceLabel} from '../node_modules/.cache/test/listing-card.js'
import {compared, scheduleSteps, stepEnds} from './engine.mjs'
import {loadPair} from './fixtures.mjs'

const noop = () => undefined
const entry = (id, implementation, lifetime = 'transient') => ({
  id,
  position: 0,
  count: 1,
  implementationId: `implementation:${implementation}`,
  implementation,
  lifetime,
  resolved: false,
})
const shape = rows => rows.map(row => [row.entry.implementation, row.status])
const listed = card => card.listing.rows.map(({row}) => row)
const configure = 'service:Gateway:IConfigureOptions<ForwardedHeadersOptions>:unkeyed'
const filters = 'service:Gateway:IStartupFilter:unkeyed'

test("registrations are matched across revisions by the comparison's identity, merged in order", () => {
  // An extractor identifies a registration by its binding (dotnet-di since identity version 2), and the same binding
  // registered again by its occurrence: the IDs here are the comparison's presented rows.
  const reg = (implementation, lifetime) => entry(`registration:${implementation}`, implementation.replace(/#\d+$/u, ''), lifetime)
  const [a, b, c] = [reg('A'), reg('B'), reg('C')]
  // Appended: the first stays, the new one is added.
  assert.deepEqual(shape(matchRegistrations([a], [reg('A'), reg('B', 'singleton')])), [
    ['A', 'unchanged'],
    ['B', 'added'],
  ])
  // Inserted in the middle: only it is added.
  assert.deepEqual(shape(matchRegistrations([a, c], [reg('A'), reg('B'), reg('C')])), [
    ['A', 'unchanged'],
    ['B', 'added'],
    ['C', 'unchanged'],
  ])
  // Removed from the middle, and a lifetime changed in place.
  assert.deepEqual(shape(matchRegistrations([a, b, c], [reg('A'), reg('C', 'scoped')])), [
    ['A', 'unchanged'],
    ['B', 'removed'],
    ['C', 'modified'],
  ])
  // Replaced in a gap: the removed come first, then the added.
  assert.deepEqual(shape(matchRegistrations([a, b, c], [reg('A'), reg('D'), reg('C')])), [
    ['A', 'unchanged'],
    ['B', 'removed'],
    ['D', 'added'],
    ['C', 'unchanged'],
  ])
  // The same binding registered again is its own row: the second occurrence is the one added.
  assert.deepEqual(
    matchRegistrations([a, c], [reg('A'), reg('C'), reg('A#2')]).map(row => [row.entry.id, row.status]),
    [
      ['registration:A', 'unchanged'],
      ['registration:C', 'unchanged'],
      ['registration:A#2', 'added'],
    ],
  )
})

test('a service registered more than once lists every registration, the last marked resolved', () => {
  const {after} = loadPair('forwarded-headers')
  const unit = buildDiModel(after).units.find(item => item.id === configure)
  assert.deepEqual(
    unit.entries.map(item => [item.implementation, item.lifetime, item.resolved]),
    [
      ['ForwardedHeadersOptionsSetup', 'transient', false],
      ['ConfigureForwardedHeadersOptions', 'singleton', true],
    ],
  )
})

test('appending a registration reads as one added row, not a swap, a lifetime change or a count change (bitwarden #8917)', async () => {
  const {before, after} = loadPair('forwarded-headers')
  const {model} = await compared(before, after)
  const diff = createDiDiff(model)
  const card = diff.units.find(unit => unit.id === configure)
  assert.deepEqual(shape(listed(card)), [
    ['ForwardedHeadersOptionsSetup', 'unchanged'],
    ['ConfigureForwardedHeadersOptions', 'added'],
  ])
  assert.deepEqual(unitFacets(card.before, card.after), [])
  assert.deepEqual(
    unitStatusParts({...card, rows: listed(card)}).map(part => part.label),
    ['Registration added'],
  )
  // The inserted startup filter is the only change among its service's registrations.
  assert.deepEqual(shape(listed(diff.units.find(unit => unit.id === filters))), [
    ['HostFilteringStartupFilter', 'unchanged'],
    ['ProxyHeadersStartupFilter', 'added'],
    ['ForwardedHeadersStartupFilter', 'unchanged'],
  ])
  const html = renderToStaticMarkup(
    createElement(DependencyInjectionRenderer, {
      init: {},
      model,
      comparing: true,
      diff: true,
      comparisonMode: 'diff',
      progress: 1,
      highlighting: 1,
      direction: 1,
      schedule: [],
      selectedId: null,
      onSelect: noop,
      onOpen: noop,
      reportSteps: noop,
      reportLegend: noop,
      controls: {},
      declareControls: noop,
      emphasis: stepEmphasis([], 1, 1),
      onAction: () => noop,
      options: {},
      reducedMotion: false,
      locale: 'en-US',
    }),
  )
  // Nothing struck through or swapped: the setup row is plain, the new one marked added, and the resolved note is on it.
  assert.doesNotMatch(html, /Registration count|Transient → Singleton|class="di-was"/u)
  assert.match(
    html,
    /<g class="di-row-registration" data-entity-id="[^"]*IConfigureOptions[^"]*registration:Gateway:ConfigureForwardedHeadersOptions" data-change="added"/u,
  )
  assert.match(html, /<text[^>]*>Added<\/text>/u)
  assert.match(
    html,
    /aria-label="Inspect implementation ConfigureForwardedHeadersOptions, registration 2 of 2 of [^"]*, the one a single injection gets[^"]*, Added"/u,
  )
  assert.match(html, /aria-label="Inspect implementation ForwardedHeadersOptionsSetup, registration 1 of 2 of [^"]*, Transient"/u)
})

test('a listing card keeps its size while its added row fades in over its own step', async () => {
  const {before, after} = loadPair('forwarded-headers')
  const {model} = await compared(before, after)
  const transition = createDiTransition(model, scheduleSteps(model))
  const at = progress => transition(progress).units.find(unit => unit.id === configure)
  const rows = progress => at(progress).listing.rows.map(row => [row.entry.implementation, row.opacity, row.resolved])
  assert.deepEqual(rows(0), [
    ['ForwardedHeadersOptionsSetup', 1, 1],
    ['ConfigureForwardedHeadersOptions', 0, 0],
  ])
  assert.deepEqual(rows(1), [
    ['ForwardedHeadersOptionsSetup', 1, 0],
    ['ConfigureForwardedHeadersOptions', 1, 1],
  ])
  assert.equal(at(0).height, at(1).height)
  assert.ok(at(0).height > transition.height)
})

/** Renderer props for the transition at `progress`, with the host's highlighting at `highlighting`. */
const transitionProps = (model, progress, highlighting) => ({
  init: {},
  model,
  comparing: true,
  progress,
  highlighting,
  direction: 1,
  schedule: scheduleSteps(model),
  selectedId: null,
  onSelect: noop,
  onOpen: noop,
  reportSteps: noop,
  reportLegend: noop,
  controls: {},
  declareControls: noop,
  get emphasis() {
    return stepEmphasis(this.schedule, this.progress, this.highlighting)
  },
  onAction: () => noop,
  options: {},
  reducedMotion: false,
  locale: 'en-US',
})
const rowOf = (html, name) => html.match(new RegExp(`<g class="di-row"[^>]*>(?:(?!<g class="di-row").)*?>${name}</`, 'su'))?.[0]

test('a row not yet arrived is hidden from sight, focus and hit testing, and a removal is struck only while emphasized', async () => {
  const {before, after} = loadPair('forwarded-headers')
  const {model} = await compared(before, after)
  // At Before, the appended registration's row keeps its room but is no part of the card.
  const start = renderToStaticMarkup(createElement(DependencyInjectionRenderer, transitionProps(model, 0, 1)))
  assert.match(
    rowOf(start, 'ConfigureForwardedHeadersOptions') ?? rowOf(start, 'ConfigureForwardedHeaders'),
    /visibility="hidden" aria-hidden="true"/u,
  )
  assert.doesNotMatch(rowOf(start, 'ForwardedHeadersOptionsSetup'), /visibility="hidden"/u)
  // Played backward (After → Before), the registration is removed: plain at the endpoint, struck in the diff.
  const {model: reverse} = await compared(after, before)
  const endpoint = renderToStaticMarkup(createElement(DependencyInjectionRenderer, transitionProps(reverse, 0, 0)))
  assert.doesNotMatch(endpoint, /data-struck/u)
  const diff = renderToStaticMarkup(
    createElement(DependencyInjectionRenderer, {...transitionProps(reverse, 1, 0), diff: true, comparisonMode: 'diff'}),
  )
  assert.match(diff, /data-row-change="removed" data-struck=""/u)
})

test('a value that differs between revisions keeps room for the longer in the transition, and diff mode stacks Before above After', () => {
  const input = revisions => ({
    service: 'IStartupFilter',
    serviceBefore: 'IStartupFilterWithAMuchLongerNameThanItHadBefore',
    note: {prefix: 'key ', text: 'edge', code: true},
    noteBefore: {prefix: 'key ', text: 'origin', code: true},
    revisions,
    rows: [
      {
        key: 'a',
        name: 'Short',
        nameBefore: 'AVeryLongImplementationNameThatWrapsOntoTwoLines',
        lifetime: [{text: 'Transient', code: false}],
        resolved: true,
        status: [],
      },
    ],
    footer: 0,
  })
  const alternate = registrationsText(input('alternate'))
  const [row] = alternate.rows
  assert.deepEqual(
    row.names.after.map(line => line.text),
    ['Short'],
  )
  assert.ok(row.names.before.length > 1)
  // Both revisions start in one place; the pill sits under the longer, so neither runs into it.
  assert.equal(row.names.before[0].y, row.names.after[0].y)
  assert.ok(row.pill > row.names.before.at(-1).y)
  assert.ok(alternate.kind.before.length > alternate.kind.after.length)
  // A note that differs takes lines of its own, each revision's in one place.
  assert.equal(alternate.note.beside, false)
  assert.equal(alternate.note.lines.before[0].y, alternate.note.lines.after[0].y)
  // Stacked, After's lines follow Before's.
  const stacked = registrationsText(input('stacked'))
  assert.ok(stacked.rows[0].names.after[0].y > stacked.rows[0].names.before.at(-1).y)
  assert.ok(stacked.kind.after[0].y > stacked.kind.before.at(-1).y)
  assert.ok(stacked.note.lines.after[0].y > stacked.note.lines.before.at(-1).y)
})

test('a row is announced by its place in its own revision, and a service by its key', async () => {
  const {before, after} = loadPair('forwarded-headers')
  // Removing the middle startup filter: the last one is the second of two, not the third of three rows drawn.
  const {model} = await compared(after, before)
  const html = renderToStaticMarkup(
    createElement(DependencyInjectionRenderer, {...transitionProps(model, 1, 1), diff: true, comparisonMode: 'diff'}),
  )
  assert.match(html, /aria-label="Inspect implementation ForwardedHeadersStartupFilter, registration 2 of 2 of IStartupFilter/u)
  assert.match(html, /aria-label="Inspect implementation ProxyHeadersStartupFilter, registration 2 of 3 of IStartupFilter[^"]*Removed"/u)
  const keyed = buildDiModel({
    entities: [
      {id: 's', kind: 'service', label: 'IClock', data: {key: 'utc'}},
      ...['0', '1'].map(n => ({id: `s:${n}`, kind: 'registration', label: n, data: {lifetime: 'Singleton', ordinal: Number(n)}})),
    ],
    relationships: ['0', '1'].map(n => ({id: `r${n}`, kind: 'registration', from: 's', to: `s:${n}`})),
  }).units[0]
  assert.match(serviceLabel(keyed, 'Unchanged'), /^Inspect service IClock, keyed utc, 2 registrations, Unchanged$/u)
})

test("a row whose registration is unchanged shows its implementation's own change, such as a rename", () => {
  const [row] = matchRegistrations([entry('r0', 'A')], [{...entry('r0', 'A'), implementation: 'ARenamed'}])
  assert.equal(row.status, 'unchanged')
  assert.equal(nameBefore(row), 'A')
  const renamed = implementationChange(row, id => (id === 'implementation:A' ? {status: 'unchanged', renamed: true} : undefined))
  assert.deepEqual(
    rowChangeParts(row, renamed).map(part => part.label),
    ['Renamed'],
  )
  assert.deepEqual(
    rowChangeParts(
      row,
      implementationChange(row, () => undefined),
    ),
    [],
  )
})

test('a card says who injects every registration as a collection, and the last row only that single injection gets it', async () => {
  // A service registered twice, and a consumer injecting it as a collection (a .NET IEnumerable<T> parameter).
  const composition = collected => ({
    entities: [
      {id: 's', kind: 'service', label: 'IStartupFilter', data: {type: 'IStartupFilter'}},
      ...['0', '1'].map(n => ({id: `s:${n}`, kind: 'registration', label: n, data: {lifetime: 'Transient', ordinal: Number(n)}})),
      {id: 'host', kind: 'service', label: 'IHostedService', data: {type: 'IHostedService'}},
      {id: 'host:0', kind: 'registration', label: '0', data: {lifetime: 'Singleton', ordinal: 0}},
      {id: 'impl:host', kind: 'implementation', label: 'GenericWebHostService', data: {type: 'GenericWebHostService'}},
    ],
    relationships: [
      ...['0', '1'].map(n => ({id: `r${n}`, kind: 'registration', from: 's', to: `s:${n}`})),
      {id: 'rh', kind: 'registration', from: 'host', to: 'host:0'},
      {id: 'ih', kind: 'implements', from: 'host:0', to: 'impl:host'},
      {id: 'd', kind: 'dependsOn', from: 'impl:host', to: 's', data: {parameter: 'filters', collection: collected, optional: false}},
    ],
  })
  const [withCollector, singly] = [true, false].map(collected => buildDiModel(composition(collected)).units.find(unit => unit.id === 's'))
  assert.deepEqual(withCollector.collectedBy, ['GenericWebHostService'])
  // A single injection says nothing about the others: no collection line.
  assert.equal(singly.collectedBy, undefined)
  assert.deepEqual(collectionNotes(withCollector, withCollector), {before: 'GenericWebHostService', after: 'GenericWebHostService'})
  assert.match(
    serviceLabel(withCollector, 'Unchanged'),
    /2 registrations, every registration injected as a collection by GenericWebHostService, Unchanged$/u,
  )
  // A revision without the consumer gets no line of its own, never the other's.
  const layout = registrationsText({
    service: 'IStartupFilter',
    collection: collectionNotes(singly, withCollector),
    revisions: 'alternate',
    rows: [],
    footer: 0,
  })
  // A name that doesn't fit beside the prefix takes the next line whole.
  assert.deepEqual(
    [layout.collection.before, layout.collection.after.map(line => line.text)],
    [[], ['All injected by', 'GenericWebHostService']],
  )

  const {before, after} = loadPair('forwarded-headers')
  const {model} = await compared(before, after)
  const html = renderToStaticMarkup(
    createElement(DependencyInjectionRenderer, {
      init: {},
      model,
      comparing: true,
      diff: true,
      comparisonMode: 'diff',
      progress: 1,
      highlighting: 1,
      direction: 1,
      schedule: [],
      selectedId: null,
      onSelect: noop,
      onOpen: noop,
      reportSteps: noop,
      reportLegend: noop,
      controls: {},
      declareControls: noop,
      emphasis: stepEmphasis([], 1, 1),
      onAction: () => noop,
      options: {},
      reducedMotion: false,
      locale: 'en-US',
    }),
  )
  assert.match(html, /class="node-detail di-collection"[^>]*><tspan[^>]*>All injected by<\/tspan>/u)
  assert.match(html, /class="node-detail di-collection"[^>]*><tspan[^>]*>GenericWebHostService<\/tspan>/u)
  assert.match(html, />For single injection</u)
  assert.doesNotMatch(html, /last wins/u)
})

/** A service's unit registered `entries` (as `buildDiModel` composes it), its service type `service`. */
const listed2 = (entries, service = 'IService') => ({
  id: 'service:S',
  serviceId: 'service:S',
  service,
  implementation: entries.at(-1).implementation,
  lifetime: 'transient',
  registrations: entries.length,
  entries: entries.map((item, position) => ({...item, position, count: entries.length, resolved: position === entries.length - 1})),
  parts: [],
})
const renamed = (id, from, to) => [entry(id, from), {...entry(id, to), implementationId: `implementation:${from}`}]

test("a row modified without its lifetime's label changing shows that label once, not struck through to itself", () => {
  const [row] = matchRegistrations([{...entry('r0', 'A', 'singleton'), declaredLifetime: 'scoped'}], [entry('r0', 'A', 'singleton')])
  assert.equal(row.status, 'modified')
  assert.deepEqual(rowLifetime(row), [{text: 'Singleton', code: false}])
})

test('a listing card stays neutral when it holds a change its rows or its service part show in their hue', () => {
  const [a, aRenamed] = renamed('r0', 'A', 'ARenamed')
  const changeOf = id => (id === 'implementation:A' ? {status: 'unchanged', renamed: true} : undefined)
  const diffCard = (before, after, changes = noop) => {
    const listing = diListing(before, after, after, [], changes)
    const card = {
      id: 'service:S',
      unit: after,
      before,
      after,
      status: 'unchanged',
      renamed: false,
      facets: [],
      dependencies: [],
      x: 0,
      y: 0,
      height: listing.layout.height,
      listing,
    }
    return renderToStaticMarkup(
      createElement(ListingDiffCard, {
        card,
        listing,
        diff: {row: () => undefined},
        emphasis: () => 1,
        selectedId: null,
        onSelect: noop,
        clipId: 'c',
        inset: 1,
        fillInset: 1,
        status: [],
        speech: 'Unchanged',
      }),
    )
  }
  // Only an implementation renamed (its registration unchanged), and only the service type changed.
  assert.match(diffCard(listed2([a, entry('r1', 'B')]), listed2([aRenamed, entry('r1', 'B')]), changeOf), /pk-holds-changes/u)
  assert.match(diffCard(listed2([a, entry('r1', 'B')], 'IOld'), listed2([a, entry('r1', 'B')], 'INew')), /pk-holds-changes/u)
  assert.doesNotMatch(diffCard(listed2([a, entry('r1', 'B')]), listed2([a, entry('r1', 'B')])), /pk-holds-changes/u)

  // Animated: the rename is emphasized over its implementation's step, and the card holds it then.
  const [before, after] = [listed2([a, entry('r1', 'B')]), listed2([aRenamed, entry('r1', 'B')])]
  const listing = transitionListing(before, after, 18, {windowsOf: noop, fallback: {time: 0.5, radius: 0.16}}, changeOf)
  const renameStep = id => (id === 'implementation:A' ? {time: 0.5, radius: 0.1} : undefined)
  const rows = rowFrames(listing, true, 0.5, renameStep, {window: {time: 0.5, radius: 0.16}, row: 'service:S'})
  const frame = {
    id: 'service:S',
    before,
    after,
    unit: after,
    status: 'unchanged',
    renamed: false,
    x: 0,
    y: 0,
    opacity: 1,
    local: 1,
    lifetime: 'transient',
    pattern: {block: 1, period: 2},
    height: listing.layout.height,
    listing: {layout: listing.layout, rows},
  }
  const animated = emphasize =>
    renderToStaticMarkup(
      createElement(ListingCard, {
        frame,
        listing: frame.listing,
        height: 74,
        emphasis: 0,
        emphasize,
        selectedId: null,
        onSelect: noop,
        clipId: 'c',
        inset: 1,
        tintInset: 1,
      }),
    )
  assert.match(
    animated((change, id) => (id === 'implementation:A' ? 1 : 0)),
    /pk-holds-changes/u,
  )
  assert.doesNotMatch(
    animated(() => 0),
    /pk-holds-changes/u,
  )
})

test("each renamed implementation's name follows its own step, as its emphasis does, not its registration's", () => {
  const [a, aRenamed] = renamed('r0', 'A', 'ARenamed')
  const [b, bRenamed] = renamed('r1', 'B', 'BRenamed')
  const listing = transitionListing(listed2([a, b]), listed2([aRenamed, bRenamed]), 18, {
    windowsOf: noop,
    fallback: {time: 0.5, radius: 0.16},
  })
  // The renames are two steps; the registrations no step changes.
  const steps = new Map([
    ['implementation:A', {time: 0.3, radius: 0.1}],
    ['implementation:B', {time: 0.7, radius: 0.1}],
  ])
  const shown = progress =>
    rowFrames(listing, true, progress, id => steps.get(id), {window: {time: 0.5, radius: 0.16}, row: 'service:S'}).map(row => [
      row.implementationStepRow,
      row.revision,
    ])
  assert.deepEqual(shown(0.1), [
    ['implementation:A', 'before'],
    ['implementation:B', 'before'],
  ])
  // Between the steps: the first rename is done, the second not yet.
  assert.deepEqual(shown(0.5), [
    ['implementation:A', 'after'],
    ['implementation:B', 'before'],
  ])
  assert.deepEqual(shown(0.9), [
    ['implementation:A', 'after'],
    ['implementation:B', 'after'],
  ])
})

test('a registration inserted above a row makes room over the step that moves its link, then arrives', async () => {
  const {before, after} = loadPair('forwarded-headers')
  const {model} = await compared(before, after)
  const transition = createDiTransition(model, scheduleSteps(model))
  const shifted = progress =>
    transition(progress)
      .units.find(unit => unit.id === filters)
      .listing.rows.find(row => row.entry.implementation === 'ForwardedHeadersStartupFilter')
  const inserted = progress =>
    transition(progress)
      .units.find(unit => unit.id === filters)
      .listing.rows.find(row => row.entry.implementation === 'ProxyHeadersStartupFilter')
  // At Before the shifted row sits where Before packs it, one row up; at After in its own place.
  assert.ok(shifted(0).dy < 0)
  assert.equal(shifted(1).dy, 0)
  // It moves in its link's own step (the comparator's first), before the inserted row arrives.
  const [firstEnd] = stepEnds(scheduleSteps(model))
  assert.equal(shifted(firstEnd).dy, 0)
  assert.equal(inserted(firstEnd).opacity, 0)
})

test('a reorder pairs each registration with itself: no row is added or removed, the moved one moves', () => {
  const reg = implementation => ({...entry(`registration:${implementation}`, implementation), link: `link:${implementation}`})
  const [a, b] = [reg('A'), reg('B')]
  assert.deepEqual(shape(matchRegistrations([a, b], [b, a])), [
    ['B', 'unchanged'],
    ['A', 'unchanged'],
  ])
  assert.deepEqual(
    registrationSlots([a, b], [b, a]).map(slot => [slot.row.entry.implementation, slot.kind]),
    [
      ['A', 'moves-from'],
      ['B', 'stays'],
      ['A', 'moves-to'],
    ],
  )
})

/** A service's unit with these registrations, as `buildDiModel` composes it. */
const unitWith = entries => ({
  id: 'service:S',
  serviceId: 'service:S',
  service: 'IService',
  implementation: entries.at(-1).implementation,
  lifetime: 'transient',
  registrations: entries.length,
  entries: entries.map((item, position) => ({...item, position, count: entries.length, resolved: position === entries.length - 1})),
  parts: [],
})
/** A step at `time` changing `rows`, with its kit windows (`stepWindows`), the way a schedule lays them out. */
const stepAt = (time, entities, relationships = []) => ({time, radius: 0.12, entities, relationships, id: `step-${time}`, index: 0})

/** No row is drawn over another while both are visible, at any moment, and none past the card's bottom. */
function assertNeverOverlaps(before, after, steps, label) {
  const rows = new Map()
  for (const item of [...before, ...after]) {
    rows.set(item.id, {
      id: item.id,
      status: 'unchanged',
      before: before.includes(item) ? item : undefined,
      after: after.includes(item) ? item : undefined,
    })
  }
  const windows = new Map(steps.flatMap(step => [...step.entities, ...step.relationships].map(id => [id, stepWindows(step, rows)])))
  const stepOf = id => steps.find(step => step.entities.includes(id) || step.relationships.includes(id))
  const listing = transitionListing(unitWith(before), unitWith(after), 18, {
    windowsOf: id => windows.get(id),
    fallback: {time: 0.5, radius: 0.16},
  })
  for (let index = 0; index <= 200; index++) {
    const progress = index / 200
    const drawn = rowFrames(listing, true, progress, stepOf, {window: {time: 0.5, radius: 0.16}, row: 'service:S'})
      .filter(row => row.opacity > 0.001)
      .map(row => ({name: row.entry.implementation, top: row.text.top + row.dy, bottom: row.text.top + row.dy + row.text.extent}))
      .toSorted((x, y) => x.top - y.top)
    for (const [at, row] of drawn.entries()) {
      const next = drawn[at + 1]
      if (next) assert.ok(row.bottom <= next.top + 1e-6, `${label} at ${progress}: ${row.name} overlaps ${next.name}`)
      assert.ok(row.bottom <= listing.layout.height - 18 + 1e-6, `${label} at ${progress}: ${row.name} passes the card's bottom`)
    }
  }
}

test('rows never overlap while one is replaced by a taller one, whatever order the steps come in', () => {
  const reg = (implementation, ordinal) => ({
    ...entry(`registration:${implementation}`, implementation),
    link: `link:${implementation}:${ordinal}`,
  })
  const [a, b, c] = [reg('A', 0), reg('B', 1), reg('C', 2)]
  const d = reg('DAVeryLongImplementationNameThatWrapsOntoMoreThanOneLine', 1)
  const before = [a, b, c],
    after = [a, d, c]
  const removeB = ['registration:B'],
    addD = [d.id]
  assertNeverOverlaps(before, after, [stepAt(0.5, [...removeB, ...addD])], 'one step')
  assertNeverOverlaps(before, after, [stepAt(0.3, removeB), stepAt(0.7, addD)], 'removal first')
  assertNeverOverlaps(before, after, [stepAt(0.3, addD), stepAt(0.7, removeB)], 'addition first')
})

test('an insertion makes room before it arrives, even when its step comes before the shifted link', () => {
  const [a, c] = [
    {...entry('registration:A', 'A'), link: 'link:A'},
    {...entry('registration:C', 'C'), link: 'link:C'},
  ]
  const b = {...entry('registration:B', 'BAVeryLongImplementationNameThatWrapsOntoMoreThanOneLine'), link: 'link:B'}
  assertNeverOverlaps([a, c], [a, b, c], [stepAt(0.3, [b.id]), stepAt(0.7, [], ['link:C'])], 'addition first')
  assertNeverOverlaps([a, c], [a, b, c], [stepAt(0.3, [], ['link:C']), stepAt(0.7, [b.id])], 'link first')
})

test('a reordered row fades out, its places swap while it is hidden, and it fades in: it never crosses a visible row', () => {
  const reg = implementation => ({...entry(`registration:${implementation}`, implementation), link: `link:${implementation}`})
  const [a, b, c] = [reg('A'), reg('B'), reg('C')]
  const links = ['link:A', 'link:B', 'link:C']
  assertNeverOverlaps([a, b], [b, a], [stepAt(0.5, [], ['link:A', 'link:B'])], 'swap')
  assertNeverOverlaps([a, b, c], [c, a, b], [stepAt(0.5, [], links)], 'last to first')
  assertNeverOverlaps([a, b, c], [c, a, b], [stepAt(0.3, [], ['link:C']), stepAt(0.7, [], ['link:A', 'link:B'])], 'moved first')
  assertNeverOverlaps([a, b, c], [c, a, b], [stepAt(0.3, [], ['link:A', 'link:B']), stepAt(0.7, [], ['link:C'])], 'moved last')
})

test("the resolved note moves with the reorder that changes the last registration, not the unit's fallback window", () => {
  const reg = implementation => ({...entry(`registration:${implementation}`, implementation), link: `link:${implementation}`})
  const [a, b] = [reg('A'), reg('B')]
  const step = stepAt(0.2, [], ['link:A', 'link:B'])
  const rows = new Map([a, b].map(item => [item.id, {id: item.id, status: 'unchanged', before: item, after: item}]))
  const windows = stepWindows(step, rows)
  const listing = transitionListing(unitWith([a, b]), unitWith([b, a]), 18, {
    windowsOf: id => (id === 'link:A' || id === 'link:B' ? windows : undefined),
    fallback: {time: 0.5, radius: 0.16},
  })
  const resolvedAt = progress =>
    Object.fromEntries(
      rowFrames(listing, true, progress, noop, {window: {time: 0.5, radius: 0.16}, row: 'service:S'}).map(row => [
        row.entry.implementation,
        row.resolved,
      ]),
    )
  const end = step.time + step.radius
  // Settled once the reorder's step ends, long before the fallback window (0.34 to 0.66) begins.
  assert.deepEqual(resolvedAt(end), {A: 1, B: 0})
  // What a row's label says (its place and whether it is resolved) settles with it, not over the fallback window.
  const labels = progress =>
    Object.fromEntries(
      rowFrames(listing, true, progress, noop, {window: {time: 0.5, radius: 0.16}, row: 'service:S'}).map(row => [
        row.entry.implementation,
        [row.entry.position, row.entry.resolved, row.revision],
      ]),
    )
  assert.deepEqual(labels(0), {A: [0, false, 'after'], B: [1, true, 'after']})
  assert.deepEqual(labels(end), {A: [1, true, 'after'], B: [0, false, 'after']})
  assert.deepEqual(resolvedAt(0), {A: 0, B: 1})
  assert.deepEqual(resolvedAt(0.4), resolvedAt(0.6))
})

test('a row paired with a different binding is modified, and says its implementation changed', () => {
  const [row] = matchRegistrations([entry('r0', 'A')], [entry('r0', 'B')])
  assert.equal(row.status, 'modified')
  assert.deepEqual(row.facets, ['implementation'])
  // Its lifetime didn't change: its pill shows it once, never `Transient → Transient`.
  assert.deepEqual(rowLifetime(row), [{text: 'Transient', code: false}])
  assert.deepEqual(
    rowChangeParts(row, implementationChange(row, noop)).map(part => part.label),
    ['Implementation changed'],
  )
  const [both] = matchRegistrations([entry('r0', 'A')], [entry('r0', 'B', 'singleton')])
  assert.deepEqual(
    rowChangeParts(both, undefined).map(part => part.label),
    ['Implementation and lifetime changed'],
  )
  // A renamed implementation is the same row of the comparison: no binding change.
  const [rename] = matchRegistrations([entry('r0', 'A')], [{...entry('r0', 'ARenamed'), implementationId: 'implementation:A'}])
  assert.equal(rename.status, 'unchanged')
})

test("a reversal keeps the row at the same place, and moves the others over their own links' steps", () => {
  const reg = (implementation, position) => ({
    ...entry(`registration:${implementation}`, implementation),
    link: `link:${implementation}`,
    position,
  })
  const before = [reg('A', 0), reg('B', 1), reg('C', 2)]
  const after = [reg('C', 0), reg('B', 1), reg('A', 2)]
  assert.deepEqual(
    registrationSlots(before, after).map(slot => [slot.row.entry.implementation, slot.kind]),
    [
      ['A', 'moves-from'],
      ['C', 'moves-to'],
      ['B', 'stays'],
      ['C', 'moves-from'],
      ['A', 'moves-to'],
    ],
  )
  // Only the links whose ordinal changed are scheduled: everything settles by the step's end.
  const step = stepAt(0.2, [], ['link:A', 'link:C'])
  assertNeverOverlaps(before, after, [step], 'reversal')
  const windows = stepWindows(step, new Map())
  const listing = transitionListing(unitWith(before), unitWith(after), 18, {
    windowsOf: id => (id === 'link:A' || id === 'link:C' ? windows : undefined),
    fallback: {time: 0.5, radius: 0.16},
  })
  const frames = progress =>
    rowFrames(listing, true, progress, noop, {window: {time: 0.5, radius: 0.16}, row: 'service:S'}).map(row => [
      row.entry.implementation,
      row.dy,
      row.opacity,
    ])
  assert.deepEqual(frames(step.time + step.radius), frames(1))
})
