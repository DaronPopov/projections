import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {stepEmphasis} from '@githubnext/projections-renderer-kit'
// `npm test` compiles src/ (without the browser entry) to this cache directory first.
import {implementationChange, matchRegistrations, nameBefore, rowChangeParts} from '../node_modules/.cache/test/registrations.js'
import {registrationsText} from '../node_modules/.cache/test/registration-text.js'
import {collectionNotes} from '../node_modules/.cache/test/collection.js'
import {createDiDiff, diListing, rowLifetime} from '../node_modules/.cache/test/diff-model.js'
import {unitFacets} from '../node_modules/.cache/test/facets.js'
import {unitStatusParts} from '../node_modules/.cache/test/diff.js'
import {createDiTransition} from '../node_modules/.cache/test/transition.js'
import {buildDiModel} from '../node_modules/.cache/test/model.js'
import {DependencyInjectionRenderer} from '../node_modules/.cache/test/renderer.js'
import {ListingCard, ListingDiffCard, serviceLabel} from '../node_modules/.cache/test/listing-card.js'
import {rowFrames, transitionListing} from '../node_modules/.cache/test/listing-transition.js'
import {compared, scheduleSteps} from './engine.mjs'
import {loadPair} from './fixtures.mjs'

const noop = () => undefined
const entry = (id, implementation, lifetime = 'transient') => ({
  id,
  implementationId: `implementation:${implementation}`,
  implementation,
  lifetime,
  resolved: false,
})
const shape = rows => rows.map(row => [row.entry.implementation, row.status])
const listed = card => card.listing.rows.map(({row}) => row)
const configure = 'service:Gateway:IConfigureOptions<ForwardedHeadersOptions>:unkeyed'
const filters = 'service:Gateway:IStartupFilter:unkeyed'

test('registrations are matched across revisions by implementation in order, never by position', () => {
  const [a, b, c] = [entry('r0', 'A'), entry('r1', 'B'), entry('r2', 'C')]
  // Appended: the first stays, the new one is added.
  assert.deepEqual(shape(matchRegistrations([a], [entry('r0', 'A'), entry('r1', 'B', 'singleton')])), [
    ['A', 'unchanged'],
    ['B', 'added'],
  ])
  // Inserted in the middle: only it is added, though every later registration's positional ID shifted.
  assert.deepEqual(shape(matchRegistrations([a, entry('r1', 'C')], [entry('r0', 'A'), entry('r1', 'B'), entry('r2', 'C')])), [
    ['A', 'unchanged'],
    ['B', 'added'],
    ['C', 'unchanged'],
  ])
  // Removed from the middle, and a lifetime changed in place.
  assert.deepEqual(shape(matchRegistrations([a, b, c], [entry('r0', 'A'), entry('r1', 'C', 'scoped')])), [
    ['A', 'unchanged'],
    ['B', 'removed'],
    ['C', 'modified'],
  ])
  // Replaced in a gap: the removed come first, then the added.
  assert.deepEqual(shape(matchRegistrations([a, b, c], [entry('r0', 'A'), entry('r1', 'D'), entry('r2', 'C')])), [
    ['A', 'unchanged'],
    ['B', 'removed'],
    ['D', 'added'],
    ['C', 'unchanged'],
  ])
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
  assert.match(html, /<g class="di-row-registration" data-entity-id="[^"]*IConfigureOptions[^"]*registration:1" data-change="added"/u)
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
  const listing = transitionListing(before, after, 18, changeOf)
  const renameStep = id => (id === 'implementation:A' ? {time: 0.5, radius: 0.1} : undefined)
  const rows = rowFrames(listing, true, 0.5, renameStep, {window: {time: 0.5, radius: 0.16}, row: 'service:S', local: 0.5})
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
  const listing = transitionListing(listed2([a, b]), listed2([aRenamed, bRenamed]), 18)
  // The renames are two steps; the registrations no step changes.
  const steps = new Map([
    ['implementation:A', {time: 0.3, radius: 0.1}],
    ['implementation:B', {time: 0.7, radius: 0.1}],
  ])
  const shown = progress =>
    rowFrames(listing, true, progress, id => steps.get(id), {window: {time: 0.5, radius: 0.16}, row: 'service:S', local: 0}).map(row => [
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
