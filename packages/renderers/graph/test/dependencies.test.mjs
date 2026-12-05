import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createNativeEngine} from '@githubnext/projections-engine/native'
import {
  changesScope,
  comparisonModel,
  createGraphTransition,
  followContext,
  extractionModel,
  isChanged,
  sampleSpline,
  scheduleSteps,
  scopedModel,
  stepEnds,
} from '@githubnext/projections-renderer-kit'
import {compareVersions, versionStatus} from '../node_modules/.cache/test/dependencies/versions.js'
import {dependencyView} from '../node_modules/.cache/test/dependencies/model.js'
import {dependencyContext} from '../node_modules/.cache/test/dependencies/scope.js'

const engine = createNativeEngine()
const fixture = name => JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), 'utf8'))
const compare = async (before, after) => comparisonModel(before, after, await engine.compare(before, after))
const ids = view => view.model.entities.map(row => row.id)
const viewRow = (view, id) => view.model.entities.find(item => item.id === id)
const summaries = view => view.model.entities.filter(item => item.id.startsWith('transitive:'))
const ownerOf = summary => summary.id.slice('transitive:'.length)

test('one revision shows the roots and their direct dependencies, with transitive packages summarized', () => {
  const extraction = fixture('npm-workspace-v2')
  const view = dependencyView(extractionModel(extraction), [], new Set())
  assert.deepEqual([...view.roots].toSorted(), ['workspace:@shop/api', 'workspace:@shop/web', 'workspace:shop'])
  for (const id of ['package:express', 'package:zod', 'package:react', 'package:react-dom']) assert.ok(view.direct.has(id), id)
  assert.ok(!view.direct.has('workspace:@shop/web'), 'a workspace member stays a root')
  assert.ok(!ids(view).includes('package:body-parser'))
  const express = viewRow(view, 'transitive:package:express')
  assert.match(express.after.label, /^\d+ more packages$/u)
  assert.equal(express.status, 'unchanged')
  // Every installed package is either a card or counted in exactly one summary.
  const external = extraction.entities.filter(entity => entity.kind === 'external-package').length
  assert.equal(
    summaries(view).reduce((sum, item) => sum + item.after.data.count, 0),
    view.collapsed,
  )
  assert.equal(external, view.collapsed + ids(view).filter(id => id.startsWith('package:')).length)
  // Each summary hangs off the package that owns it.
  assert.ok(view.model.relationships.some(edge => edge.after?.from === 'package:express' && edge.after.to === 'transitive:package:express'))
  // Cards name workspaces and packages, not the extractor's kinds.
  assert.equal(viewRow(view, 'workspace:@shop/api').after.kind, 'workspace')
  assert.equal(viewRow(view, 'package:express').after.kind, 'package')
  // The same documents always present the same graph.
  assert.equal(
    JSON.stringify(dependencyView(extractionModel(extraction), [], new Set()).model.entities),
    JSON.stringify(view.model.entities),
  )
})

test('expanding a package shows what it pulls in; all shows every package and no summaries', () => {
  const model = extractionModel(fixture('npm-workspace-v2'))
  const closed = dependencyView(model, [], new Set())
  const expanded = dependencyView(model, [], new Set(['package:express']))
  for (const id of ['package:body-parser', 'package:router', 'package:send']) assert.ok(ids(expanded).includes(id), id)
  // The summary's card stays, with the same ID and edge, to collapse what it counted.
  const summary = viewRow(closed, 'transitive:package:express').after
  const collapse = viewRow(expanded, 'transitive:package:express').after
  assert.equal(collapse.label, `Collapse ${summary.data.count} packages`)
  assert.deepEqual(collapse.data, {count: summary.data.count, expanded: true})
  assert.ok(expanded.model.relationships.some(edge => edge.after?.from === 'package:express' && edge.after.to === collapse.id))
  assert.ok(!summaries(closed).some(item => item.after.data.expanded), 'no collapse card until expanded')
  const all = dependencyView(model, [], 'all')
  assert.equal(all.collapsed, 0)
  assert.equal(all.model.entities.length, model.entities.length)
  assert.equal(summaries(all).length, 0)
})

test('collapsing an expanded package hides what it showed, and expanding it again restores what was open inside', () => {
  const model = extractionModel(fixture('npm-workspace-v2'))
  const closed = dependencyView(model, [], new Set())
  const express = dependencyView(model, [], new Set(['package:express']))
  // body-parser, expanded inside express, shows packages express alone doesn't, whatever the order of their IDs.
  const nested = dependencyView(model, [], new Set(['package:express', 'package:body-parser']))
  const inner = ids(nested).find(id => id.startsWith('package:') && !ids(express).includes(id))
  assert.ok(inner, 'an expanded package inside an expanded one shows its packages')
  assert.match(viewRow(nested, 'transitive:package:body-parser').after.label, /^Collapse \d+ packages?$/u)
  // Collapsing express hides body-parser and everything it showed, back to express's summary.
  const collapsed = dependencyView(model, [], new Set(['package:body-parser']))
  assert.deepEqual(ids(collapsed), ids(closed))
  assert.equal(viewRow(collapsed, 'transitive:package:express').after.label, viewRow(closed, 'transitive:package:express').after.label)
  // Re-expanding express brings body-parser back expanded.
  assert.deepEqual(ids(dependencyView(model, [], new Set(['package:body-parser', 'package:express']))), ids(nested))
})

test('every change and the path that pulls it in stays visible; summaries change only with their owner', async () => {
  for (const [from, to] of [
    ['npm-workspace-v2', 'npm-workspace-v3'],
    ['npm-workspace-v1', 'npm-workspace-v2'],
  ]) {
    const model = await compare(fixture(from), fixture(to))
    const view = dependencyView(model, [], new Set())
    const shown = new Set(ids(view))
    for (const change of model.entities.filter(isChanged)) assert.ok(shown.has(change.id), `${from}: ${change.id}`)
    for (const change of model.relationships.filter(isChanged)) {
      assert.ok(
        view.model.relationships.some(edge => edge.id === change.id),
        `${from}: relationship ${change.id}`,
      )
    }
    for (const summary of summaries(view)) {
      if (summary.status === 'unchanged') continue
      assert.equal(summary.status, model.entities.find(item => item.id === ownerOf(summary)).status, summary.id)
    }
  }
  // React DOM's scheduler is transitive, so the path that pulls it in is shown.
  const small = dependencyView(await compare(fixture('npm-workspace-v2'), fixture('npm-workspace-v3')), [], new Set())
  for (const id of ['workspace:@shop/web', 'package:react-dom', 'package:scheduler', 'package:clsx']) assert.ok(ids(small).includes(id), id)
  assert.ok(ids(small).includes('transitive:package:express'), 'unchanged subgraphs stay collapsed')
})

test('summary cards arrive and leave in the step of the package that owns them', async () => {
  const model = await compare(fixture('npm-workspace-v1'), fixture('npm-workspace-v2'))
  const view = dependencyView(model, [], new Set())
  for (const summary of summaries(view).filter(item => item.status !== 'unchanged')) {
    const step = view.model.steps.find(item => item.entities.includes(ownerOf(summary)))
    assert.ok(step?.entities.includes(summary.id), summary.id)
  }
})

test("a NuGet project and its one target framework are one card, the framework's shown as its project; membership relationships are not dependencies", () => {
  const view = dependencyView(extractionModel(fixture('nuget-after')), [], 'all')
  assert.deepEqual([...view.roots].toSorted(), ['nuget-target:Api:net9.0', 'nuget-target:Worker:net9.0'])
  assert.ok(!ids(view).some(id => id.startsWith('nuget-project')), ids(view).join(','))
  // The framework's card names its project, with the framework beside it; the project's rows map to it.
  const card = viewRow(view, 'nuget-target:Api:net9.0').after
  assert.deepEqual([card.kind, card.label, card.data.targetFramework], ['project', 'Api', 'net9.0'])
  assert.equal(view.model.entityRow.after.get('nuget-project:Api'), 'nuget-target:Api:net9.0')
  assert.equal(view.folded.get('nuget-project:Api'), 'nuget-target:Api:net9.0')
  assert.ok(!view.model.relationships.some(edge => ['resolved', 'targets'].includes(edge.after.kind)))
  assert.ok(view.direct.size > 0)
  assert.ok(
    [...view.direct].every(id => id.startsWith('nuget-library')),
    [...view.direct].join(','),
  )
})

test('a fold keeps every change: steps leave out only the folded projects, and a project arrives with its framework', async () => {
  const model = await compare(fixture('nuget-library-before'), fixture('nuget-library-after'))
  const schedule = scheduleSteps(model)
  const view = dependencyView(model, schedule, new Set(), 'primary')
  const project = 'nuget-project:Orders.Storage'
  for (const steps of [view.model.steps, view.schedule]) {
    assert.ok(steps.every(step => !step.entities.includes(project)))
  }
  for (const id of [
    'nuget-library:Orders.Storage:net9.0:polly',
    'nuget-library:Orders.Storage:net9.0:polly.core',
    'nuget-library:Orders.Storage:net9.0:newtonsoft.json',
  ]) {
    assert.ok(
      view.model.steps.some(step => step.entities.includes(id)),
      id,
    )
  }
  // A project added with its framework folds too.
  const after = fixture('nuget-after')
  const before = {
    ...after,
    entities: after.entities.filter(entity => !entity.id.includes('Worker')),
    relationships: after.relationships.filter(edge => !edge.id.includes('Worker')),
  }
  const added = await compare(before, after)
  const grown = dependencyView(added, scheduleSteps(added), new Set())
  assert.ok(!ids(grown).some(id => id.startsWith('nuget-project')))
  assert.equal(viewRow(grown, 'nuget-target:Worker:net9.0').status, 'added')
  assert.ok(grown.model.steps.some(step => step.entities.includes('nuget-target:Worker:net9.0')))
})

test('a project with several target frameworks, or one retargeted or renamed, keeps every project and framework a card, in every project', async () => {
  const entity = (id, kind, label = id.split(':').at(-1)) => ({id, kind, label, data: kind === 'package' ? {version: '1.0.0'} : {}})
  const edge = (kind, from, to) => ({id: `${kind}:${from}:${to}`, kind, from, to})
  const graph = frameworks => ({
    protocolVersion: 0,
    schema: 'graph/v0',
    entities: [
      entity('nuget-project:Api', 'project'),
      entity('nuget-project:Cli', 'project'),
      entity('nuget-target:Cli:net9.0', 'target-framework'),
      entity('nuget-library:Cli:net9.0:serilog', 'package'),
      ...frameworks.flatMap(framework => [
        entity(`nuget-target:Api:${framework}`, 'target-framework'),
        entity(`nuget-library:Api:${framework}:polly`, 'package'),
      ]),
    ],
    relationships: [
      edge('targets', 'nuget-project:Cli', 'nuget-target:Cli:net9.0'),
      edge('direct-dependency', 'nuget-target:Cli:net9.0', 'nuget-library:Cli:net9.0:serilog'),
      ...frameworks.flatMap(framework => [
        edge('targets', 'nuget-project:Api', `nuget-target:Api:${framework}`),
        edge('direct-dependency', `nuget-target:Api:${framework}`, `nuget-library:Api:${framework}:polly`),
      ]),
    ],
  })
  const projects = view => ids(view).filter(id => id.startsWith('nuget-project'))
  // Two frameworks: each a card beside its project, and Cli's too, so every project's packages line up in one column.
  const several = dependencyView(extractionModel(graph(['net8.0', 'net9.0'])), [], new Set())
  assert.deepEqual(projects(several), ['nuget-project:Api', 'nuget-project:Cli'])
  assert.equal(viewRow(several, 'nuget-target:Cli:net9.0').after.kind, 'target-framework')
  // Retargeted from net8.0 to net9.0: projects and frameworks stay cards, so the change shows.
  const model = await compare(graph(['net8.0']), graph(['net9.0']))
  const retargeted = dependencyView(model, scheduleSteps(model), new Set())
  assert.deepEqual(projects(retargeted), ['nuget-project:Api', 'nuget-project:Cli'])
  for (const id of ['nuget-target:Api:net8.0', 'nuget-target:Api:net9.0']) assert.ok(ids(retargeted).includes(id), id)
  // One framework each: both fold.
  assert.deepEqual(projects(dependencyView(extractionModel(graph(['net9.0'])), [], new Set())), [])
  // A project that starts or stops targeting its framework while both stay keeps its card, so the change shows.
  const untargeted = graph(['net9.0'])
  untargeted.relationships = untargeted.relationships.filter(row => row.id !== 'targets:nuget-project:Api:nuget-target:Api:net9.0')
  const targeted = await compare(untargeted, graph(['net9.0']))
  assert.deepEqual(projects(dependencyView(targeted, scheduleSteps(targeted), new Set())), ['nuget-project:Api', 'nuget-project:Cli'])
  // A renamed project keeps its card, so its rename shows.
  const model9 = extractionModel(graph(['net9.0']))
  const renamed = {
    ...model9,
    entities: model9.entities.map(row => (row.id === 'nuget-project:Api' ? {...row, renamed: true} : row)),
  }
  assert.deepEqual(projects(dependencyView(renamed, [], new Set())), ['nuget-project:Api', 'nuget-project:Cli'])
})

test('Swift package targets and products are roots; the packages they use are direct dependencies', () => {
  const entity = (id, kind) => ({id, kind, label: id, data: {}})
  const edge = (kind, from, to) => ({id: `${kind}:${from}:${to}`, kind, from, to})
  const extraction = {
    protocolVersion: 0,
    schema: 'graph/v0',
    entities: [
      entity('product:Harbor', 'product'),
      entity('target:Harbor', 'target'),
      entity('target:HarborCore', 'target'),
      entity('package:swift-log', 'external-package'),
      entity('package:swift-atomics', 'external-package'),
    ],
    relationships: [
      edge('includes', 'product:Harbor', 'target:Harbor'),
      edge('depends-on', 'target:Harbor', 'target:HarborCore'),
      edge('depends-on', 'target:HarborCore', 'package:swift-log'),
    ],
  }
  const view = dependencyView(extractionModel(extraction), [], new Set())
  assert.deepEqual([...view.roots].toSorted(), ['product:Harbor', 'target:Harbor', 'target:HarborCore'])
  assert.ok(view.direct.has('package:swift-log'))
})

test('version changes read as upgrades and downgrades in icon and word', () => {
  assert.equal(compareVersions('19.1.0', '19.2.0'), 'upgraded')
  assert.equal(compareVersions('^18.3.0', '^17.0.2'), 'downgraded')
  assert.equal(compareVersions('1.0.0-rc.1', '1.0.0'), 'upgraded')
  assert.equal(compareVersions('github:acme/kit#abc', 'github:acme/kit#def'), 'changed')
  const change = (before, after, extra = {}) => ({
    id: 'p',
    status: 'modified',
    before: {id: 'p', kind: 'package', label: 'p', data: {version: before}},
    after: {id: 'p', kind: 'package', label: 'p', data: {version: after}},
    ...extra,
  })
  assert.deepEqual(versionStatus(change('1.0.0', '2.0.0')), [{status: 'modified', glyph: '↑', icon: 'upgraded', label: 'Upgraded'}])
  assert.deepEqual(versionStatus(change('2.0.0', '1.0.0')), [{status: 'modified', glyph: '↓', icon: 'downgraded', label: 'Downgraded'}])
  assert.equal(versionStatus(change('1.0.0', '1.0.0')), undefined)
  assert.equal(versionStatus(change('1.0.0', '2.0.0', {renamed: true})), undefined)
})

/** Relationships drawn through a card other than their own endpoints, at each progress. */
function crossings(transition, progresses) {
  const failures = new Set()
  for (const progress of progresses) {
    const frame = transition(progress)
    const cards = frame.nodes.filter(node => !node.group && node.opacity > 0.5)
    for (const edge of frame.edges.filter(candidate => !candidate.containment && candidate.opacity > 0.5)) {
      const points = sampleSpline(edge.points, 3)
      for (const card of cards) {
        if (card.id === edge.fromId || card.id === edge.toId) continue
        const [left, right, top, bottom] = [
          card.x - card.width / 2 + 2,
          card.x + card.width / 2 - 2,
          card.y - card.height / 2 + 2,
          card.y + card.height / 2 - 2,
        ]
        if (points.some(point => point.x > left && point.x < right && point.y > top && point.y < bottom)) {
          failures.add(`${edge.key} through ${card.id} at ${progress}`)
        }
      }
    }
  }
  return [...failures]
}

async function dependencyTransition(from, to) {
  const model = await compare(fixture(from), fixture(to))
  const schedule = scheduleSteps(model)
  const view = dependencyView(model, schedule, new Set())
  return {schedule: view.schedule, transition: await createGraphTransition(view.model, view.schedule, {orientation: 'horizontal'})}
}

test('while scrubbing a dependency graph, no visible relationship passes through a visible card', async () => {
  const frames = Array.from({length: 201}, (_, index) => index / 200)
  for (const [from, to] of [
    ['npm-workspace-v2', 'npm-workspace-v3'],
    ['npm-workspace-v3', 'npm-workspace-v2'],
    ['nuget-before', 'nuget-after'],
    ['nuget-library-before', 'nuget-library-after'],
  ]) {
    const {transition} = await dependencyTransition(from, to)
    assert.deepEqual(crossings(transition, frames).slice(0, 8), [], `${from} to ${to}`)
  }
  // A major upgrade rewires dozens of packages at once: routes may brush a card while
  // cards make room or close gaps, but never at rest, at either endpoint or a step's hold.
  const {schedule, transition} = await dependencyTransition('npm-workspace-v1', 'npm-workspace-v2')
  assert.deepEqual(crossings(transition, [0, 1, ...stepEnds(schedule, 1)]).slice(0, 8), [])
})

test('primary paths: each package keeps the edge that pulls it in and every added or removed dependency; the rest are counted on its card', async () => {
  for (const [beforeFixture, afterFixture] of [
    ['npm-workspace-v1', 'npm-workspace-v2'],
    ['npm-workspace-v2', 'npm-workspace-v3'],
    ['nuget-before', 'nuget-after'],
    ['nuget-library-before', 'nuget-library-after'],
  ]) {
    const model = await compare(fixture(beforeFixture), fixture(afterFixture))
    const every = dependencyView(model, scheduleSteps(model), new Set(), 'all')
    const primary = dependencyView(model, scheduleSteps(model), new Set(), 'primary')
    // The same packages: only edges are left out.
    assert.deepEqual(ids(primary), ids(every))
    const kept = new Set(primary.model.relationships.map(row => row.id))
    const dropped = every.model.relationships.filter(row => !kept.has(row.id))
    // Never a structural change: what's left out is unchanged or a version-range update.
    for (const row of dropped) assert.ok(row.status === 'unchanged' || row.status === 'modified', `${row.id} is ${row.status}`)
    // Each left-out edge is counted on its package, and the counts are exactly those left out.
    const pairs = row =>
      ['before', 'after']
        .filter(side => row[side])
        .map(side => ({from: model.entityRow[side].get(row[side].from), to: model.entityRow[side].get(row[side].to)}))
    const drawn = new Set(primary.model.relationships.flatMap(row => pairs(row).map(({from, to}) => `${from}>${to}`)))
    const targets = new Map()
    for (const row of dropped) {
      for (const {from: source, to: id} of pairs(row)) {
        if (!drawn.has(`${source}>${id}`)) targets.set(id, new Set([...(targets.get(id) ?? []), source]))
      }
    }
    for (const [id, sources] of targets) assert.deepEqual(new Set(primary.otherDependents.get(id)), sources, id)
    assert.equal(primary.otherDependents.size, targets.size)
    // Every shown package but the roots still has a drawn edge into it.
    const into = new Set(primary.model.relationships.flatMap(row => pairs(row).map(({to}) => to)))
    for (const row of primary.model.entities) {
      if (!primary.roots.has(row.id) && every.model.relationships.some(edge => pairs(edge).some(({to}) => to === row.id))) {
        assert.ok(into.has(row.id), `${row.id} lost every edge into it`)
      }
    }
  }
  // Express 5 shares many packages: a third of the edges go, all of them range updates.
  const model = await compare(fixture('npm-workspace-v1'), fixture('npm-workspace-v2'))
  const every = dependencyView(model, scheduleSteps(model), new Set(), 'all').model.relationships.length
  const primary = dependencyView(model, scheduleSteps(model), new Set(), 'primary').model.relationships.length
  assert.ok(primary <= every * 0.75, `${primary} of ${every} edges drawn`)
})

test('primary paths: a second root depending only on what the first pulls in keeps its edges, not counted as a dependent', async () => {
  // Two starter templates (nothing depends on them, so both are roots) sharing every option they enable.
  const node = (id, kind) => ({id, kind, label: id})
  const edge = (from, to) => ({id: `${from}>${to}`, kind: 'enables', from, to})
  const revision = version => ({
    protocolVersion: 0,
    schema: 'graph/v0',
    entities: [
      node('template:single', 'template'),
      node('template:web', 'template'),
      node('option:css', 'option'),
      node('option:html', 'option'),
      {...node('dep:tailwind', 'dependency'), data: {version}},
    ],
    relationships: [
      edge('template:single', 'option:css'),
      edge('template:single', 'option:html'),
      edge('template:web', 'option:css'),
      edge('template:web', 'option:html'),
      edge('option:css', 'dep:tailwind'),
    ],
  })
  const model = await compare(revision('0.3'), revision('0.4'))
  const view = dependencyView(model, scheduleSteps(model), new Set(), 'primary')
  const drawn = new Set(view.model.relationships.map(row => row.id))
  for (const id of ['template:web>option:css', 'template:web>option:html']) assert.ok(drawn.has(id), `${id} is drawn`)
  assert.deepEqual([...view.otherDependents.keys()], [])
})

test("the Changes scope of an added dependency draws the path to the package that declares it, not the target's other dependents", () => {
  // A monorepo: the workspace has a renderer and an integration, which both use linkedom; fixtures use the integration.
  const workspace = id => ({id, kind: 'workspace', label: id, data: {workspaceMember: true}})
  const external = id => ({id, kind: 'external-package', label: id})
  const uses = (from, to) => ({id: `${from}>${to}`, kind: 'depends-on', from, to})
  const fixtures = Array.from({length: 40}, (_, index) => `workspace:fixture-${index}`)
  const entities = [...['workspace:root', 'workspace:renderer', 'workspace:mdx', ...fixtures].map(workspace), external('package:linkedom')]
  const relationships = [
    uses('workspace:root', 'workspace:renderer'),
    uses('workspace:root', 'workspace:mdx'),
    uses('workspace:mdx', 'package:linkedom'),
    ...fixtures.map(id => uses(id, 'workspace:mdx')),
  ]
  const added = uses('workspace:renderer', 'package:linkedom')
  const graph = edges => ({protocolVersion: 0, schema: 'graph/v0', entities, relationships: edges})
  const model = comparisonModel(graph(relationships), graph([...relationships, added]), {
    protocolVersion: 0,
    changes: [{id: added.id, collection: 'relationships', before: [], after: [added.id], status: 'added', correspondence: 'none'}],
    steps: [{changes: [added.id]}],
  })
  // What the canvas lays out under the Changes scope with a renderer's context (as the kit's shell adds it).
  const laidOut = context => {
    const scope = changesScope(model, {query: '', changesOnly: true, ids: null})
    const shown = new Set([...scope.shown, ...context(model, scope.changes)])
    return scopedModel(model, shown)
      .model.entities.map(row => row.id)
      .toSorted()
  }
  assert.deepEqual(laidOut(dependencyContext), ['package:linkedom', 'workspace:renderer', 'workspace:root'])
  // Following every dependent of both ends drew the integration and every fixture besides.
  const both = laidOut((all, changes) => followContext(all, changes, {incoming: () => true}))
  assert.equal(both.length, entities.length)
  // A changed package still keeps everything that depends on it, up to the workspace.
  const bumped = comparisonModel(graph(relationships), graph(relationships), {
    protocolVersion: 0,
    changes: [],
    steps: [],
  })
  assert.deepEqual(
    [...dependencyContext(bumped, new Set(['package:linkedom']))].filter(id => !id.includes('>')).toSorted(),
    ['workspace:mdx', 'workspace:root', ...fixtures].toSorted(),
  )
})

test('the Changes scope of a large Cargo workspace lays out one changed crate with only the crates that use it', () => {
  // cargo-dependencies: every crate is a `package`, its workspace's flagged `workspaceMember`; 90 workspace crates and
  // 600 crates from crates.io, nearly every workspace crate using one errors crate.
  const crate = (name, member) => ({
    id: `cargo:${name}:${member ? 'local' : '1.0.0'}`,
    kind: 'package',
    label: name,
    data: {version: member ? '0.0.1' : '1.0.0', workspaceMember: member},
  })
  const uses = (from, to) => ({id: `depends-on:${from.id}:${to.id}`, kind: 'depends-on', from: from.id, to: to.id})
  const [root, dispatch, requirements, errors] = ['uv', 'uv-dispatch', 'uv-requirements', 'uv-errors'].map(name => crate(name, true))
  const members = Array.from({length: 86}, (_, index) => crate(`uv-crate-${index}`, true))
  const external = Array.from({length: 600}, (_, index) => crate(`crate-${index}`, false))
  const relationships = [
    uses(root, dispatch),
    uses(dispatch, requirements),
    ...members.flatMap(member => [uses(root, member), uses(member, errors)]),
    ...[requirements, errors, ...members].flatMap((member, index) =>
      [0, 1, 2].map(step => uses(member, external[(index * 7 + step) % 600])),
    ),
  ]
  const entities = [root, dispatch, requirements, errors, ...members, ...external]
  const graph = (edges, items = entities) => ({protocolVersion: 0, schema: 'graph/v0', entities: items, relationships: edges})
  const laidOut = (model, context) => {
    const scope = changesScope(model, {query: '', changesOnly: true, ids: null})
    const shown = new Set([...scope.shown, ...context(model, scope.changes)])
    return scopedModel(model, shown)
      .model.entities.map(row => row.id)
      .toSorted()
  }
  const every = (all, changes) => followContext(all, changes, {incoming: () => true})
  // uv-requirements starts using uv-errors.
  const added = uses(requirements, errors)
  const edge = comparisonModel(graph(relationships), graph([...relationships, added]), {
    protocolVersion: 0,
    changes: [{id: added.id, collection: 'relationships', before: [], after: [added.id], status: 'added', correspondence: 'none'}],
    steps: [{changes: [added.id]}],
  })
  assert.deepEqual(laidOut(edge, dependencyContext), [dispatch.id, errors.id, requirements.id, root.id].toSorted())
  assert.ok(laidOut(edge, every).length > members.length, 'every crate using uv-errors, before')
  // One crate from crates.io changes version: the crates using it, and what uses them, up to the workspace.
  const bumped = {...external[22], data: {...external[22].data, version: '1.1.0'}}
  const version = comparisonModel(
    graph(relationships),
    graph(
      relationships,
      entities.map(item => (item.id === bumped.id ? bumped : item)),
    ),
    {
      protocolVersion: 0,
      changes: [
        {id: bumped.id, collection: 'entities', before: [bumped.id], after: [bumped.id], status: 'modified', correspondence: 'exact'},
      ],
      steps: [{changes: [bumped.id]}],
    },
  )
  // Only uv-crate-1 uses it, and only uv uses that.
  assert.deepEqual(laidOut(version, dependencyContext), [bumped.id, members[1].id, root.id].toSorted())
})
