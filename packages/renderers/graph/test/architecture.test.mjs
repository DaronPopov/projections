import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createNativeEngine} from '@githubnext/projections-engine/native'
import {comparisonModel, createGraphTransition, extractionModel, moduleGroups, scheduleSteps} from '@githubnext/projections-renderer-kit'
import {
  architectureBoundaryKinds,
  boundaryKindsOf,
  architectureView,
  collapseAbove,
  oneRevisionCollapseAbove,
} from '../node_modules/.cache/test/architecture/collapse.js'
import {colorValue} from '../node_modules/.cache/test/facts/fields.js'

const engine = createNativeEngine()
const fixture = name => JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), 'utf8'))
const large = async () => {
  const before = fixture('large-architecture-before'),
    after = fixture('large-architecture-after')
  return comparisonModel(before, after, await engine.compare(before, after))
}
const cards = view => view.model.entities.filter(row => row.id.startsWith('boundary:'))
const shows = (view, id) => view.model.entities.some(row => row.id === id)

test('a large comparison collapses every unchanged boundary and keeps the changed one open', async () => {
  const model = await large()
  const view = architectureView(model, new Set(), new Set())
  assert.ok(view.collapsible)
  // Billing has every change; the rest of the boundaries are unchanged.
  assert.ok(shows(view, 'billing/invoicing') && shows(view, 'billing/service-01'))
  // Shared holds both hubs, which a changed relationship touches.
  assert.deepEqual(
    cards(view).map(row => row.id),
    ['analytics', 'apps', 'catalog', 'extractors', 'gateway', 'identity', 'messaging', 'search', 'storage'].map(id => `boundary:${id}`),
  )
  const extractors = cards(view).find(row => row.id === 'boundary:extractors')
  assert.equal(extractors.after.label, 'extractors')
  assert.equal(extractors.after.data.count, 30)
  // Far fewer cards to lay out, and every relationship ends at a card that is drawn.
  assert.ok(view.model.entities.length < model.entities.length / 2, `${view.model.entities.length} cards`)
  const drawn = new Set(view.model.entities.map(row => row.id))
  for (const row of view.model.relationships) {
    const relationship = row.after ?? row.before
    assert.ok(drawn.has(relationship.from) && drawn.has(relationship.to), row.id)
  }
  // Relationships into a collapsed boundary join its card once per pair of cards.
  const joined = view.model.relationships.filter(row => row.id.startsWith('boundary-link:'))
  assert.equal(new Set(joined.map(row => `${row.after.from}->${row.after.to}`)).size, joined.length)
  assert.ok(joined.every(row => row.status === 'unchanged'))
})

test('a boundary holding a changed relationship stays open, and a pinned entity opens its boundary', async () => {
  const model = await large()
  // service-03 itself is unchanged; only its dependency moved to the other hub, which keeps both hubs' boundary open.
  const view = architectureView(model, new Set(), new Set(['catalog/service-05']))
  assert.ok(shows(view, 'billing/service-03'))
  assert.ok(shows(view, 'shared/sdk') && shows(view, 'shared/schemas'))
  assert.ok(shows(view, 'catalog/service-05'), 'pinned')
  assert.ok(!shows(view, 'boundary:catalog'))
})

test('an expanded boundary shows its components with a card to collapse it again', async () => {
  const model = await large()
  const view = architectureView(model, new Set(['search']), new Set())
  assert.ok(shows(view, 'search/service-01'))
  const closer = view.cards.get('boundary-collapse:search')
  assert.deepEqual(closer, {boundary: 'search', count: 16, open: true})
  assert.equal(architectureView(model, 'all', new Set()).model, model)
})

test('one revision draws every component up to its own limit, past the one at which a comparison collapses', async () => {
  const modules = fixture('module-architecture')
  const components = modules.entities.filter(entity => entity.kind !== 'module').length
  assert.ok(components > collapseAbove && components <= oneRevisionCollapseAbove)
  const view = architectureView(extractionModel(modules), new Set(), new Set())
  assert.equal(view.collapsible, false)
  assert.equal(view.model.entities.length, modules.entities.length)
  const compared = architectureView(comparisonModel(modules, modules, await engine.compare(modules, modules)), new Set(), new Set())
  assert.ok(compared.collapsible && cards(compared).length, 'a comparison of the same size collapses its unchanged boundaries')
})

test('a small architecture, or one revision of a large one, collapses as its size says', async () => {
  const small = fixture('platform-before')
  assert.ok(small.entities.length <= collapseAbove)
  const view = architectureView(extractionModel(small), new Set(), new Set())
  assert.equal(view.model.entities.length, small.entities.length)
  const one = architectureView(extractionModel(fixture('large-architecture-after')), new Set(), new Set())
  assert.ok(one.collapsible)
  assert.ok(cards(one).length >= 10, 'every boundary collapses in one revision')
})

test('the collapsed large architecture lays out', async () => {
  const model = await large()
  const view = architectureView(model, new Set(), new Set())
  const transition = await createGraphTransition(view.model, scheduleSteps(view.model), {compound: true, footer: true})
  assert.ok(transition.diff.nodes.some(node => node.id === 'boundary:extractors' && !node.group))
  assert.ok(transition.diff.nodes.some(node => node.id === 'billing' && node.group))
})

test("a summary card carries its boundary's own data, so it can be described and sized like a card", async () => {
  const model = await large()
  const described = {
    ...model,
    entities: model.entities.map(row =>
      row.id === 'extractors'
        ? {
            ...row,
            before: {...row.before, data: {description: 'Every extractor', code: 18000}},
            after: {...row.after, data: {description: 'Every extractor', code: 18000}},
          }
        : row,
    ),
  }
  const card = cards(architectureView(described, new Set(), new Set())).find(row => row.id === 'boundary:extractors')
  assert.deepEqual(card.after.data, {description: 'Every extractor', code: 18000, count: 30, collapsed: true, boundaryKind: 'module'})
})

test('a boundary open for its changes shows its unchanged components as one card, which opens it whole', async () => {
  const model = await large()
  const view = architectureView(model, new Set(), new Set())
  const rest = view.model.entities.find(row => row.id === 'boundary-rest:shared')
  assert.deepEqual([rest.after.kind, rest.after.label], ['unchanged', '4 components'])
  assert.deepEqual(view.cards.get('boundary-rest:shared'), {boundary: 'shared', count: 4, open: false, rest: true})
  // Its components are hidden behind it, their relationships joined to it, and it sits inside the boundary.
  const hiddenHere = [...view.hidden].filter(([, boundary]) => boundary === 'shared').map(([id]) => id)
  assert.equal(hiddenHere.length, 4)
  assert.ok(hiddenHere.every(id => !shows(view, id)))
  assert.ok(
    view.model.relationships.some(
      row => row.after?.kind === 'contains' && row.after.from === 'shared' && row.after.to === 'boundary-rest:shared',
    ),
  )
  // Opened, every component shows, with a card that closes the unchanged ones again.
  const opened = architectureView(model, new Set(['shared']), new Set())
  assert.ok(hiddenHere.every(id => shows(opened, id)))
  assert.deepEqual(opened.cards.get('boundary-collapse:shared'), {boundary: 'shared', count: 4, open: true, rest: true})
})

test('packages that only contain others are boundaries too, and a collapsed one is labelled with its kind', async () => {
  const asPackages = document => ({
    ...document,
    entities: document.entities.map(entity => (entity.kind === 'module' ? {...entity, kind: 'package'} : entity)),
  })
  const before = asPackages(fixture('large-architecture-before')),
    after = asPackages(fixture('large-architecture-after'))
  const model = comparisonModel(before, after, await engine.compare(before, after))
  const view = architectureView(model, new Set(), new Set())
  const extractors = cards(view).find(row => row.id === 'boundary:extractors')
  // Its kind line reads the boundary's kind; its own kind is no boundary kind.
  assert.equal(view.cards.get('boundary:extractors').boundary, 'extractors')
  assert.equal(model.entities.find(row => row.id === 'extractors').after.kind, 'package')
  assert.ok(!architectureBoundaryKinds.includes(extractors.after.kind))
  // Color by kind colors it as its boundary, as the legend lists it.
  assert.equal(colorValue(extractors.after, 'kind'), 'package')
  assert.equal(extractors.after.data.count, 30)
})

test('two packages sharing a child are cards, not boundaries, so the child is neither counted twice nor hidden', async () => {
  const shared = document => {
    const packaged = {
      ...document,
      entities: document.entities.map(entity => (entity.kind === 'module' ? {...entity, kind: 'package'} : entity)),
    }
    const child = packaged.relationships.find(edge => edge.kind === 'contains' && edge.from === 'extractors').to
    return {
      ...packaged,
      relationships: [...packaged.relationships, {id: `contains:analytics->${child}`, kind: 'contains', from: 'analytics', to: child}],
    }
  }
  const before = shared(fixture('large-architecture-before')),
    after = shared(fixture('large-architecture-after'))
  const model = comparisonModel(before, after, await engine.compare(before, after))
  const view = architectureView(model, new Set(), new Set())
  const ids = cards(view).map(row => row.id)
  assert.ok(!ids.includes('boundary:extractors') && !ids.includes('boundary:analytics'), ids.join(', '))
  assert.ok(ids.includes('boundary:storage'))
})

const packaged = document => ({
  ...document,
  entities: document.entities.map(entity => (entity.kind === 'module' ? {...entity, kind: 'package'} : entity)),
})

test("a descendant two boundaries' children share stays outside both, uncounted", async () => {
  const shared = document => {
    const document_ = packaged(document)
    const child = boundary => document_.relationships.find(edge => edge.kind === 'contains' && edge.from === boundary).to
    const [x, y] = [child('extractors'), child('analytics')]
    return {
      ...document_,
      entities: [...document_.entities, {id: 'shared-z', kind: 'service', label: 'z'}],
      relationships: [
        ...document_.relationships,
        {id: `contains:${x}->shared-z`, kind: 'contains', from: x, to: 'shared-z'},
        {id: `contains:${y}->shared-z`, kind: 'contains', from: y, to: 'shared-z'},
      ],
    }
  }
  const before = shared(fixture('large-architecture-before')),
    after = shared(fixture('large-architecture-after'))
  const model = comparisonModel(before, after, await engine.compare(before, after))
  const view = architectureView(model, new Set(), new Set())
  const extractors = cards(view).find(row => row.id === 'boundary:extractors')
  assert.equal(extractors.after.data.count, 30)
  assert.ok(shows(view, 'shared-z'))
})

test('a boundary is judged on both revisions, as the canvas lays them out', async () => {
  // A service holds storage before and another package after. The service also calls that package, so it is no
  // boundary: in the union storage has a parent that isn't one, so the canvas draws storage as a card and the unchanged
  // package inside it as one too: neither collapses.
  const rewired = (document, to) => {
    const document_ = packaged(document)
    return {
      ...document_,
      entities: [
        ...document_.entities,
        {id: 'holder', kind: 'service', label: 'holder'},
        {id: 'elsewhere', kind: 'package', label: 'elsewhere'},
        {id: 'storage/inner', kind: 'package', label: 'inner'},
        {id: 'storage/inner/a', kind: 'service', label: 'a'},
        {id: 'storage/inner/b', kind: 'service', label: 'b'},
      ],
      relationships: [
        ...document_.relationships,
        {id: 'rewired', kind: 'contains', from: 'holder', to},
        {id: 'calls:holder->elsewhere', kind: 'calls', from: 'holder', to: 'elsewhere'},
        {id: 'contains:storage->inner', kind: 'contains', from: 'storage', to: 'storage/inner'},
        {id: 'contains:inner->a', kind: 'contains', from: 'storage/inner', to: 'storage/inner/a'},
        {id: 'contains:inner->b', kind: 'contains', from: 'storage/inner', to: 'storage/inner/b'},
      ],
    }
  }
  const before = rewired(fixture('large-architecture-before'), 'storage'),
    after = rewired(fixture('large-architecture-after'), 'elsewhere')
  const model = comparisonModel(before, after, await engine.compare(before, after))
  const view = architectureView(model, new Set(), new Set())
  assert.ok(!cards(view).some(row => row.id === 'boundary:storage/inner'))
  assert.ok(shows(view, 'storage/inner/a'))
})

test("a summary card whose members share a descendant isn't a boundary round it", async () => {
  // Package p holds x and y, which both hold z and nothing links to: z stays outside p, and their containment joins p's
  // card to z, its only relationship.
  const shared = document => {
    const document_ = packaged(document)
    const entity = (id, kind) => ({id, kind, label: id})
    const contains = (from, to) => ({id: `contains:${from}->${to}`, kind: 'contains', from, to})
    return {
      ...document_,
      entities: [...document_.entities, entity('p', 'package'), entity('p/x', 'service'), entity('p/y', 'service'), entity('z', 'service')],
      relationships: [...document_.relationships, contains('p', 'p/x'), contains('p', 'p/y'), contains('p/x', 'z'), contains('p/y', 'z')],
    }
  }
  const before = shared(fixture('large-architecture-before')),
    after = shared(fixture('large-architecture-after'))
  const model = comparisonModel(before, after, await engine.compare(before, after))
  const view = architectureView(model, new Set(), new Set())
  assert.ok(view.model.relationships.some(row => row.after?.from === 'boundary:p' && row.after.to === 'z'))
  // As the canvas groups the collapsed view, the card is a card.
  const rows = view.model.entityRow.after
  const nodes = view.model.entities.map(row => ({id: row.id, kind: (row.after ?? row.before).kind}))
  const edges = view.model.relationships.map(row => {
    const edge = row.after ?? row.before
    return {id: row.id, kind: edge.kind, from: rows.get(edge.from) ?? edge.from, to: rows.get(edge.to) ?? edge.to}
  })
  assert.ok(!moduleGroups(nodes, edges, architectureBoundaryKinds).has('boundary:p'))
})

test("a boundary's rest card leaves out a component whose container stays shown, so the boundary stays one", async () => {
  // Package p holds w, x and y, and x holds z, so the canvas draws z inside p. Only x changes: w and y join p's rest
  // card, but z stays beside x, since a card with x and p both containing it would make p a card too.
  const nested = (document, version) => {
    const document_ = packaged(document)
    const entity = (id, data = {}) => ({id, kind: 'service', label: id, data})
    const contains = (from, to) => ({id: `contains:${from}->${to}`, kind: 'contains', from, to})
    return {
      ...document_,
      entities: [
        ...document_.entities,
        {id: 'p', kind: 'package', label: 'p'},
        entity('p/w'),
        entity('p/x', {version}),
        entity('p/y'),
        entity('p/z'),
      ],
      relationships: [...document_.relationships, contains('p', 'p/w'), contains('p', 'p/x'), contains('p', 'p/y'), contains('p/x', 'p/z')],
    }
  }
  const before = nested(fixture('large-architecture-before'), 1),
    after = nested(fixture('large-architecture-after'), 2)
  const model = comparisonModel(before, after, await engine.compare(before, after))
  const view = architectureView(model, new Set(), new Set())
  assert.deepEqual(view.cards.get('boundary-rest:p'), {boundary: 'p', count: 2, open: false, rest: true})
  assert.ok(shows(view, 'p/z'))
  const rows = view.model.entityRow.after
  const nodes = view.model.entities.map(row => ({id: row.id, kind: (row.after ?? row.before).kind}))
  const edges = view.model.relationships.map(row => {
    const edge = row.after ?? row.before
    return {id: row.id, kind: edge.kind, from: rows.get(edge.from) ?? edge.from, to: rows.get(edge.to) ?? edge.to}
  })
  assert.ok(moduleGroups(nodes, edges, architectureBoundaryKinds).has('p'))
})

test("a boundary's rest card leaves out components that share what they contain, so it stays outside", async () => {
  // Package p holds c, v, w, x and y, and x and y both hold z, so the canvas draws z outside p. Only c changes: v and w
  // join p's rest card, but x and y stay apart, since one card holding both would contain z alone and draw it in p.
  const shared = (document, version) => {
    const document_ = packaged(document)
    const entity = (id, data = {}) => ({id, kind: 'service', label: id, data})
    const contains = (from, to) => ({id: `contains:${from}->${to}`, kind: 'contains', from, to})
    const members = ['p/c', 'p/v', 'p/w', 'p/x', 'p/y']
    return {
      ...document_,
      entities: [
        ...document_.entities,
        {id: 'p', kind: 'package', label: 'p'},
        ...members.map(id => entity(id, id === 'p/c' ? {version} : {})),
        entity('z'),
      ],
      relationships: [...document_.relationships, ...members.map(id => contains('p', id)), contains('p/x', 'z'), contains('p/y', 'z')],
    }
  }
  const before = shared(fixture('large-architecture-before'), 1),
    after = shared(fixture('large-architecture-after'), 2)
  const model = comparisonModel(before, after, await engine.compare(before, after))
  const view = architectureView(model, new Set(), new Set())
  assert.deepEqual(view.cards.get('boundary-rest:p'), {boundary: 'p', count: 2, open: false, rest: true})
  const rows = view.model.entityRow.after
  const nodes = view.model.entities.map(row => ({id: row.id, kind: (row.after ?? row.before).kind}))
  const edges = view.model.relationships.map(row => {
    const edge = row.after ?? row.before
    return {id: row.id, kind: edge.kind, from: rows.get(edge.from) ?? edge.from, to: rows.get(edge.to) ?? edge.to}
  })
  const groups = moduleGroups(nodes, edges, architectureBoundaryKinds)
  assert.ok(groups.has('p'))
  assert.ok(!groups.get('p').includes('z'))
})

test('an Aspire AppHost is a boundary round the resources it declares', async () => {
  const before = fixture('aspire-before'),
    after = fixture('aspire-after')
  const model = comparisonModel(before, after, await engine.compare(before, after))
  const nodes = model.entities.map(row => ({id: row.id, kind: (row.after ?? row.before).kind}))
  const edges = model.relationships.map(row => {
    const edge = row.after ?? row.before
    return {id: row.id, kind: edge.kind, from: edge.from, to: edge.to}
  })
  // Every resource of both revisions, the added ordering ones and the unchanged ones alike.
  assert.equal(moduleGroups(nodes, edges, architectureBoundaryKinds).get('app-host:src/Shop.AppHost')?.length, nodes.length - 1)
})

test('nesting follows containment: any containment-only container is a boundary, whatever its kind', async () => {
  const before = fixture('service-contracts-before'),
    after = fixture('service-contracts-after')
  const model = comparisonModel(before, after, await engine.compare(before, after))
  assert.deepEqual(boundaryKindsOf(model).toSorted(), ['app-host', 'module', 'package', 'service'])
  const view = architectureView(model, 'all', new Set())
  const nodes = view.model.entities.map(row => ({id: row.id, kind: (row.after ?? row.before).kind}))
  const edges = view.model.relationships.map(row => row.after ?? row.before)
  const groups = moduleGroups(nodes, edges, boundaryKindsOf(model))
  assert.deepEqual([...groups.keys()].toSorted(), [
    'service:Basket.API',
    'service:Catalog.API',
    'service:Ordering.API',
    'service:Payment.API',
  ])
  // A container with any other relationship stays a card.
  const calling = {
    ...after,
    relationships: [...after.relationships, {id: 'calls', kind: 'calls', from: 'service:Payment.API', to: 'service:Basket.API'}],
  }
  const nodesAfter = calling.entities.map(({id, kind}) => ({id, kind}))
  assert.ok(!moduleGroups(nodesAfter, calling.relationships, boundaryKindsOf(model)).has('service:Payment.API'))
})

test('a container that changes kind as it gains or loses its containment still nests, either way', async () => {
  const before = fixture('service-contracts-before')
  // Payment.API was a component that contained nothing; After it is a service holding its events and handler.
  const component = {
    ...before,
    entities: before.entities.map(entity => (entity.id === 'service:Payment.API' ? {...entity, kind: 'component'} : entity)),
    relationships: before.relationships.filter(edge => !(edge.kind === 'contains' && edge.from === 'service:Payment.API')),
  }
  const service = fixture('service-contracts-after')
  for (const [from, to] of [
    [component, service],
    [service, component],
  ]) {
    const model = comparisonModel(from, to, await engine.compare(from, to))
    assert.ok(boundaryKindsOf(model).includes('component'))
    const view = architectureView(model, 'all', new Set())
    const nodes = view.model.entities.map(row => ({id: row.id, kind: (row.after ?? row.before).kind}))
    const edges = view.model.relationships.map(row => row.after ?? row.before)
    assert.ok(moduleGroups(nodes, edges, boundaryKindsOf(model)).has('service:Payment.API'))
  }
})
