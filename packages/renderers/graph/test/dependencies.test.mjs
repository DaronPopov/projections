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
import {compareVersions, shownVersionOf, versionStatus} from '../node_modules/.cache/test/dependencies/versions.js'
import {dependencyFacts} from '../node_modules/.cache/test/dependencies/facts.js'
import {dependencyView} from '../node_modules/.cache/test/dependencies/model.js'
import {dependencyContext} from '../node_modules/.cache/test/dependencies/scope.js'
import {reachNote} from '../node_modules/.cache/test/dependencies/view.js'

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

test('every change is drawn or presented by the card of the package that brings it', async () => {
  for (const [from, to] of [
    ['npm-workspace-v2', 'npm-workspace-v3'],
    ['npm-workspace-v1', 'npm-workspace-v2'],
    ['python-workspace-2025', 'python-workspace-2026'],
  ]) {
    const model = await compare(fixture(from), fixture(to))
    const view = dependencyView(model, [], new Set())
    const shown = new Set(ids(view))
    for (const change of model.entities.filter(isChanged)) {
      assert.ok(shown.has(change.id) || shown.has(view.folded.get(change.id)), `${from}: ${change.id}`)
    }
    // Every direct dependency change is drawn.
    for (const change of model.entities.filter(isChanged)) {
      if (view.direct.has(change.id)) assert.ok(shown.has(change.id), `${from}: ${change.id}`)
    }
  }
  // React DOM moves to 19.2 and its scheduler with it: React DOM's card presents the scheduler.
  const small = dependencyView(await compare(fixture('npm-workspace-v2'), fixture('npm-workspace-v3')), [], new Set())
  for (const id of ['workspace:@shop/web', 'package:react-dom', 'package:clsx']) assert.ok(ids(small).includes(id), id)
  assert.ok(!ids(small).includes('package:scheduler'))
  assert.equal(small.folded.get('package:scheduler'), 'package:react-dom')
  assert.ok(ids(small).includes('transitive:package:express'), 'unchanged subgraphs stay collapsed')
  // Express 5's packages fold into its card: the graph is its direct dependencies.
  const express = dependencyView(await compare(fixture('npm-workspace-v1'), fixture('npm-workspace-v2')), [], new Set())
  assert.ok(
    ids(express)
      .filter(id => !id.startsWith('transitive:'))
      .every(id => express.roots.has(id) || express.direct.has(id)),
  )
})

test('packages that come and go only with a direct dependency that comes or goes fold into its summary card', async () => {
  // A bundler migration: webpack and its plugins leave the web app and Rspack arrives, with about 150 packages between them.
  const model = await compare(fixture('npm-bundler-webpack'), fixture('npm-bundler-rspack'))
  const view = dependencyView(model, scheduleSteps(model), new Set())
  const shown = new Set(ids(view))
  const direct = [
    '@rspack/cli',
    '@rspack/core',
    '@rspack/plugin-react-refresh',
    'babel-loader',
    'css-loader',
    'html-webpack-plugin',
    'webpack',
    'webpack-cli',
  ]
  for (const name of direct) assert.ok(shown.has(`package:${name}`), name)
  assert.equal(viewRow(view, 'workspace:@shop/web').status, 'modified')
  // What each brought or took is counted on its card, not drawn.
  for (const name of ['acorn', 'terser', 'enhanced-resolve', '@rspack/binding', 'yargs']) assert.ok(!shown.has(`package:${name}`), name)
  assert.equal(viewRow(view, 'transitive:package:webpack').status, 'removed')
  assert.equal(viewRow(view, 'transitive:package:@rspack/core').status, 'added')
  // The card of the package that brought it presents it, so the host finds it there.
  assert.equal(view.folded.get('package:enhanced-resolve'), 'package:webpack')
  assert.equal(view.folded.get('package:@rspack/binding'), 'package:@rspack/core')
  // browserslist leaves with webpack but stays for autoprefixer: unchanged, so it stays folded too.
  assert.ok(!shown.has('package:browserslist'))
  assert.ok(view.model.entities.length < 50, `${view.model.entities.length} cards`)
  const changed = model.entities.filter(isChanged).length
  assert.ok(changed > 140, `${changed} changed packages`)
  // Every step names only cards that are drawn: a folded package is its owner's card.
  for (const step of view.schedule) for (const id of step.entities) assert.ok(shown.has(id), `step names ${id}`)
  assert.ok(view.schedule.some(step => step.entities.includes('transitive:package:webpack')))

  // A workspace member leaving takes the packages only it used, which fold into the cards of its direct dependencies.
  const cleanup = dependencyView(await compare(fixture('npm-bundler-rspack'), fixture('npm-bundler-cleanup')), [], new Set())
  for (const id of ['workspace:@shop/admin', 'package:react-admin', 'package:chart.js', 'package:lodash']) {
    assert.equal(viewRow(cleanup, id)?.status, 'removed', id)
  }
  for (const id of ['package:@mui/material', 'package:ra-core', 'package:@kurkle/color']) assert.ok(!ids(cleanup).includes(id), id)
  assert.equal(viewRow(cleanup, 'transitive:package:react-admin').status, 'removed')
  // react stays for the web app: a shared package of a removed member is unchanged.
  assert.equal(viewRow(cleanup, 'package:react').status, 'unchanged')
})

test('a folded package always has a card to count it in every revision it is in, and each card one step', async () => {
  const workspace = {id: 'workspace:w', kind: 'package', label: 'w', data: {workspaceMember: true}}
  const pkg = id => ({id: `package:${id}`, kind: 'external-package', label: id, data: {version: '1.0.0'}})
  const edge = (from, to) => ({id: `${from}>${to}`, kind: 'dependencies', from, to})
  // Before: w → a → shared. After: w → b → shared → fresh. a leaves, b arrives; shared stays.
  const before = {
    protocolVersion: 0,
    schema: 'graph/v0',
    entities: [workspace, pkg('a'), pkg('shared')],
    relationships: [edge('workspace:w', 'package:a'), edge('package:a', 'package:shared')],
  }
  const after = {
    protocolVersion: 0,
    schema: 'graph/v0',
    entities: [workspace, pkg('b'), pkg('shared'), pkg('fresh')],
    relationships: [edge('workspace:w', 'package:b'), edge('package:b', 'package:shared'), edge('package:shared', 'package:fresh')],
  }
  // Every hidden package is counted once in each revision it's in, on a card that revision has.
  const counted = (from, to) =>
    compare(from, to).then(model => {
      const view = dependencyView(model, scheduleSteps(model), new Set())
      const shown = new Set(ids(view))
      for (const side of ['before', 'after']) {
        const hidden = model.entities.filter(row => row[side] && !shown.has(row.id)).length
        const total = summaries(view).reduce((sum, card) => sum + (card[side]?.data?.count ?? 0), 0)
        assert.equal(total, hidden, `${side}: ${total} counted, ${hidden} hidden`)
      }
      return view
    })
  const view = await counted(before, after)
  // shared stays folded: in a's card Before and b's After, where fresh joins it.
  assert.ok(!ids(view).includes('package:shared'))
  assert.equal(viewRow(view, 'transitive:package:a').before.data.count, 1)
  assert.equal(viewRow(view, 'transitive:package:b').after.data.count, 2)
  assert.equal(view.folded.get('package:fresh'), 'package:b')
  // Expanding b shows shared and keeps a card to collapse it again.
  const open = dependencyView(await compare(before, after), [], new Set(['package:b']))
  assert.ok(ids(open).includes('package:shared'))
  assert.equal(viewRow(open, 'transitive:package:b')?.after?.data?.expanded, true)
  // a leaves, so the package it shared with b moves to b's card: that change is in a's step.
  const shared = {
    protocolVersion: 0,
    schema: 'graph/v0',
    entities: [workspace, pkg('a'), pkg('b'), pkg('shared'), pkg('base')],
    relationships: [
      edge('workspace:w', 'package:a'),
      edge('workspace:w', 'package:b'),
      edge('package:a', 'package:shared'),
      edge('package:b', 'package:shared'),
      edge('package:b', 'package:base'),
    ],
  }
  const left = {
    ...shared,
    entities: shared.entities.filter(row => row.id !== 'package:a'),
    relationships: shared.relationships.filter(row => !row.id.includes('package:a')),
  }
  const transfer = await compare(shared, left)
  const moved = dependencyView(transfer, scheduleSteps(transfer), new Set())
  assert.equal(viewRow(moved, 'transitive:package:b').status, 'modified')
  const holding = moved.schedule.filter(step => step.entities.includes('transitive:package:b'))
  assert.equal(holding.length, 1)
  assert.ok(holding[0].entities.includes('package:a'))
  // z gains packages from removed a and c: its card joins the same change, and draws its edge there, both ways round.
  const three = {
    protocolVersion: 0,
    schema: 'graph/v0',
    entities: [workspace, pkg('a'), pkg('c'), pkg('z'), pkg('p'), pkg('q'), pkg('base')],
    relationships: [
      edge('workspace:w', 'package:a'),
      edge('workspace:w', 'package:c'),
      edge('workspace:w', 'package:z'),
      edge('package:a', 'package:p'),
      edge('package:c', 'package:q'),
      edge('package:z', 'package:p'),
      edge('package:z', 'package:q'),
      edge('package:z', 'package:base'),
    ],
  }
  const one = {
    ...three,
    entities: three.entities.filter(row => !['package:a', 'package:c'].includes(row.id)),
    relationships: three.relationships.filter(row => !row.id.includes('package:a') && !row.id.includes('package:c')),
  }
  for (const [from, to] of [
    [three, one],
    [one, three],
  ]) {
    const comparison = await compare(from, to)
    const steps = dependencyView(comparison, scheduleSteps(comparison), new Set()).schedule
    const at = steps.filter(step => step.entities.includes('transitive:package:z'))
    assert.equal(at.length, 1)
    assert.ok(at[0].entities.includes('package:a'), 'with a, the first cause by ID')
    assert.ok(at[0].relationships.includes('transitive-edge:package:z'))
  }
  // Only a transitive package moves to another version: the card that presents it carries the change.
  const versioned = (id, version) => ({...pkg(id), data: {version}})
  const bumped = await compare(
    {
      ...before,
      entities: [workspace, pkg('a'), versioned('deep', '1.0.0')],
      relationships: [edge('workspace:w', 'package:a'), edge('package:a', 'package:deep')],
    },
    {
      ...before,
      entities: [workspace, pkg('a'), versioned('deep', '1.1.0')],
      relationships: [edge('workspace:w', 'package:a'), edge('package:a', 'package:deep')],
    },
  )
  const bump = dependencyView(bumped, scheduleSteps(bumped), new Set())
  assert.ok(!ids(bump).includes('package:deep'))
  assert.equal(bump.folded.get('package:deep'), 'package:a')
  assert.equal(viewRow(bump, 'package:a').status, 'modified')
  assert.equal(viewRow(bump, 'transitive:package:a').status, 'modified')
  const marking = bump.schedule.filter(step => step.entities.includes('package:a'))
  assert.equal(marking.length, 1)
  assert.ok(marking[0].entities.includes('transitive:package:a'))
  // An expanded card follows each revision's members: a stops pulling shared in, which b still does.
  const both = {
    ...before,
    entities: [workspace, pkg('a'), pkg('b'), pkg('shared')],
    relationships: [
      edge('workspace:w', 'package:a'),
      edge('workspace:w', 'package:b'),
      edge('package:a', 'package:shared'),
      edge('package:b', 'package:shared'),
    ],
  }
  const dropped = {
    ...both,
    entities: [workspace, versioned('a', '2.0.0'), pkg('b'), pkg('shared')],
    relationships: both.relationships.filter(row => row.id !== 'package:a>package:shared'),
  }
  const expanded = dependencyView(await compare(both, dropped), [], new Set(['package:a']))
  const card = viewRow(expanded, 'transitive:package:a')
  assert.equal(card?.before?.data?.expanded, true)
  assert.equal(card?.after, undefined, 'After, a counts nothing to collapse')
  await counted(fixture('npm-bundler-webpack'), fixture('npm-bundler-rspack'))
  await counted(fixture('npm-bundler-rspack'), fixture('npm-bundler-cleanup'))
  for (const summary of summaries(view)) {
    const steps = view.schedule.filter(step => step.entities.includes(summary.id))
    assert.ok(steps.length <= 1, `${summary.id} is in ${steps.length} steps`)
  }
  // The bundler migration's cards too.
  const migration = await compare(fixture('npm-bundler-webpack'), fixture('npm-bundler-rspack'))
  const big = dependencyView(migration, scheduleSteps(migration), new Set())
  for (const summary of summaries(big)) {
    assert.ok(big.schedule.filter(step => step.entities.includes(summary.id)).length <= 1, summary.id)
  }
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

test("a root's indirect requirements aren't direct dependencies: they fold into its summary, which carries their upgrades", async () => {
  const state = sys => ({
    protocolVersion: 0,
    schema: 'graph/v0',
    entities: [
      {id: 'project-root', kind: 'project', label: 'example.com/tool', data: {}},
      {id: 'package:cobra', kind: 'package', label: 'github.com/spf13/cobra', data: {version: 'v1.9.1'}},
      {id: 'package:pflag', kind: 'package', label: 'github.com/spf13/pflag', data: {version: 'v1.0.6'}},
      {id: 'package:sys', kind: 'package', label: 'golang.org/x/sys', data: {version: sys}},
    ],
    relationships: ['cobra', 'pflag', 'sys'].map(name => ({
      id: `depends-on:project-root:package:${name}`,
      kind: 'depends-on',
      from: 'project-root',
      to: `package:${name}`,
      data: name === 'cobra' ? {} : {indirect: true},
    })),
  })
  const one = dependencyView(extractionModel(state('v0.31.0')), [], new Set())
  assert.deepEqual([...one.direct], ['package:cobra'])
  assert.deepEqual(ids(one).toSorted(), ['package:cobra', 'project-root', 'transitive:project-root'])
  assert.equal(viewRow(one, 'transitive:project-root').after.data.count, 2)
  // An upgraded indirect requirement is transitive churn: the root's summary card presents it and carries the change,
  // and it isn't counted among the changed direct dependencies.
  const upgraded = await compare(state('v0.31.0'), state('v0.33.0'))
  const view = dependencyView(upgraded, scheduleSteps(upgraded), new Set())
  assert.ok(!ids(view).includes('package:sys'))
  assert.ok(!view.direct.has('package:sys'))
  assert.equal(view.folded.get('package:sys'), 'project-root')
  assert.equal(viewRow(view, 'transitive:project-root').status, 'modified')
  assert.ok(!dependencyFacts(upgraded).some(fact => fact.id === 'direct'))
  // One the module starts to require shows on its own, still not as a direct dependency.
  const added = state('v0.31.0')
  added.entities.push({id: 'package:term', kind: 'package', label: 'golang.org/x/term', data: {version: 'v0.30.0'}})
  added.relationships.push({
    id: 'depends-on:project-root:package:term',
    kind: 'depends-on',
    from: 'project-root',
    to: 'package:term',
    data: {indirect: true},
  })
  const arrived = dependencyView(await compare(state('v0.31.0'), added), [], new Set())
  assert.ok(ids(arrived).includes('package:term'))
  assert.ok(!arrived.direct.has('package:term'))
})

test("a Go module's indirect-only bump changes its requirement: the Changes scope shows the module, as its card says", async () => {
  // As go-dependencies reads go.mod: each requirement carries the version it requires, indirect ones too.
  const before = fixture('go-cli-2024')
  const requirement = (extraction, id) => extraction.relationships.find(edge => edge.from === 'project-root' && edge.to === id)
  const indirect = before.relationships.filter(edge => edge.data?.indirect === true)
  assert.ok(indirect.length > 0)
  for (const edge of indirect) {
    assert.equal(edge.data.version, before.entities.find(entity => entity.id === edge.to).data.version, edge.id)
  }
  // Only one indirect requirement moves, as `go get -u` does for a module the main module doesn't import.
  const moved = indirect[0].to
  const after = structuredClone(before)
  after.entities.find(entity => entity.id === moved).data.version = 'v9.9.9'
  requirement(after, moved).data.version = 'v9.9.9'
  const model = await compare(before, after)
  const edge = requirement(before, moved).id
  assert.equal(model.relationships.find(row => row.id === edge)?.status, 'modified')
  // The host counts what this scope leaves out as hidden: the module is shown, as the context of its requirement.
  const scope = changesScope(model, {query: '', changesOnly: true, ids: null})
  assert.ok(scope.changes.has(edge))
  assert.ok(scope.shown.has('project-root'))
  // And its card holds the change: the package folds into it, and the module holds it rather than changing itself.
  const view = dependencyView(model, scheduleSteps(model), new Set())
  assert.equal(view.folded.get(moved), 'project-root')
  assert.equal(view.held.get('project-root'), 1)
})

test('an unchanged package whose folded transitive package moved holds that change rather than being modified', async () => {
  const scenario = JSON.parse(readFileSync(new URL('../scenarios.json', import.meta.url), 'utf8')).scenarios.find(
    item => item.id === 'mix-transitive-bump',
  )
  const model = await compare(scenario.before, scenario.after)
  const view = dependencyView(model, scheduleSteps(model), new Set())
  // plug folds into the first card that pulls it in, which holds its bump; nothing else holds a change.
  const card = view.folded.get('package:plug')
  assert.ok(['package:bandit', 'package:phoenix'].includes(card), card)
  assert.deepEqual([...view.held], [[card, 1]])
  // The card is itself unchanged in the comparison.
  assert.equal(model.entities.find(row => row.id === card).status, 'unchanged')
  // A renamed card is a change of its own: it keeps its status rather than holding the package's.
  const renamed = {...model, entities: model.entities.map(row => (row.id === card ? {...row, renamed: true} : row))}
  assert.deepEqual([...dependencyView(renamed, scheduleSteps(renamed), new Set()).held], [])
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

test('without a lockfile, a package shows its declared range, and a range update modifies it', () => {
  const root = name => ({id: `workspace:${name}`, kind: 'package', label: name, data: {workspaceMember: true}})
  const pkg = (name, data) => ({id: `package:${name}`, kind: 'external-package', label: name, ...(data ? {data} : {})})
  const declare = (from, name, version) => ({
    id: `dependency:["${from}","dependencies","${name}"]`,
    kind: 'dependencies',
    from: `workspace:${from}`,
    to: `package:${name}`,
    label: version,
    data: {type: 'dependencies', version},
  })
  const same = item => ({id: item.id, before: item, after: item, status: 'unchanged', correspondence: 'exact'})
  const modified = (before, after) => ({id: before.id, before, after, status: 'modified', correspondence: 'exact'})
  const added = after => ({id: after.id, after, status: 'added', correspondence: 'exact'})
  const entities = [
    ...['app', 'web', 'api'].map(name => same(root(name))),
    ...['left-pad', 'zod', 'ms', 'debug'].map(name => same(pkg(name))),
    same(pkg('react', {version: '18.3.1'})),
  ]
  const relationships = [
    modified(declare('app', 'left-pad', '^1.2'), declare('app', 'left-pad', '^1.3')),
    same(declare('app', 'zod', '^3')),
    // Another workspace declares a second range.
    added(declare('web', 'zod', '^3.1')),
    // One declaration moves to a range another already has: the ranges shown stay `^1.2, ^1.3`.
    modified(declare('app', 'ms', '^1.2'), declare('app', 'ms', '^1.3')),
    same(declare('web', 'ms', '^1.2')),
    same(declare('api', 'ms', '^1.3')),
    // Two declarations of one package change in two steps.
    modified(declare('app', 'debug', '^4.1'), declare('app', 'debug', '^4.3')),
    modified(declare('web', 'debug', '^4.1'), declare('web', 'debug', '^4.3')),
    // A resolved package's card already shows its version change, if any.
    modified(declare('app', 'react', '^18.2.0'), declare('app', 'react', '^18.3.0')),
  ]
  const rowsOf = new Map(entities.map(row => [row.id, row.id]))
  const changes = relationships.filter(isChanged).map(row => row.id)
  const debugWeb = 'dependency:["web","dependencies","debug"]'
  const model = {
    mode: 'comparison',
    schema: 'graph/v0',
    before: {},
    after: {},
    entities,
    relationships,
    entityRow: {before: rowsOf, after: rowsOf},
    steps: [
      {index: 0, kind: 'restructure', entities: [], relationships: changes.filter(id => id !== debugWeb)},
      {index: 1, kind: 'restructure', entities: [], relationships: [debugWeb]},
    ],
    reverse: 'mirror',
  }
  const view = dependencyView(model, model.steps, new Set())
  const shownRanges = id => {
    const row = viewRow(view, id)
    return [row.status, shownVersionOf(row.before), shownVersionOf(row.after)]
  }
  const left = viewRow(view, 'package:left-pad')
  assert.deepEqual(shownRanges('package:left-pad'), ['modified', '^1.2', '^1.3'])
  assert.deepEqual(versionStatus(left), [{status: 'modified', glyph: '↑', icon: 'upgraded', label: 'Upgraded'}])
  assert.deepEqual(shownRanges('package:zod'), ['modified', '^3', '^3, ^3.1'])
  assert.deepEqual(shownRanges('package:ms'), ['modified', '^1.2, ^1.3', '^1.2, ^1.3'])
  assert.deepEqual(shownRanges('package:debug'), ['modified', '^4.1', '^4.3'])
  // A resolved package keeps its version and status.
  assert.deepEqual(shownRanges('package:react'), ['unchanged', '18.3.1', '18.3.1'])
  // Each changed package changes in one step: the first that changes one of its declarations.
  const changedIn = steps => steps.map(step => step.entities.toSorted())
  const once = [['package:debug', 'package:left-pad', 'package:ms', 'package:zod'], []]
  assert.deepEqual(changedIn(view.schedule), once)
  assert.deepEqual(changedIn(view.model.steps), once)
  assert.deepEqual(
    dependencyFacts(model).map(fact => [fact.id, fact.ids.toSorted()]),
    [
      ['minor-upgraded', ['package:debug', 'package:left-pad']],
      ['changed', ['package:ms', 'package:zod']],
      ['direct', ['package:debug', 'package:left-pad', 'package:ms', 'package:zod']],
    ],
  )
  // A scope that leaves a dependent out shows the whole comparison's ranges.
  const scoped = {...model, relationships: relationships.filter(row => !row.id.includes('"api"'))}
  const scopedView = dependencyView(scoped, scoped.steps, new Set(), 'all', model)
  assert.equal(shownVersionOf(viewRow(scopedView, 'package:ms').after), '^1.2, ^1.3')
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

test('routes out of one card drawn differently keep their own ports when one is untangled around the cards', async () => {
  // The Composer monorepo's diff, its cards as tall as the diff draws them: billing's modified dependency on
  // moneyphp/money runs straight on, its unchanged one on support turns back, and untangling the routes into support
  // once sent that one along ELK's course, from the middle of billing's face, hiding the modified route's first leg.
  const model = await compare(fixture('composer-storefront-2024'), fixture('composer-storefront-2025'))
  const view = dependencyView(model, scheduleSteps(model), new Set(), 'primary', model)
  const tall = {'project:.': 136, 'package:monolog%2Fmonolog': 100, 'package:guzzlehttp%2Fguzzle': 88, 'package:phpunit%2Fphpunit': 100}
  const heights = new Map(view.model.entities.map(row => [row.id, tall[row.id] ?? 60]))
  const transition = await createGraphTransition(view.model, view.schedule, {orientation: 'horizontal', footer: true, diffOnly: {heights}})
  const leaving = transition.diff.edges.filter(edge => edge.fromId === 'project:packages%2Fbilling')
  const start = edge => `${edge.points[0].x},${edge.points[0].y}`
  assert.equal(leaving.length, 2)
  assert.notEqual(start(leaving[0]), start(leaving[1]), leaving.map(start).join(' and '))
})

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
  // A major upgrade, or a year of releases, rewires dozens of packages at once: routes may brush
  // a card while cards make room or close gaps, but never at rest, at either endpoint or a step's hold.
  for (const [from, to] of [
    ['npm-workspace-v1', 'npm-workspace-v2'],
    ['python-workspace-2025', 'python-workspace-2026'],
  ]) {
    const {schedule, transition} = await dependencyTransition(from, to)
    assert.deepEqual(crossings(transition, [0, 1, ...stepEnds(schedule, 1)]).slice(0, 8), [], `${from} to ${to}`)
  }
})

test('primary paths: each package keeps the edge that pulls it in and every added or removed dependency; a card counts the dependents not connected to it', async () => {
  for (const [beforeFixture, afterFixture] of [
    ['npm-workspace-v1', 'npm-workspace-v2'],
    ['npm-workspace-v2', 'npm-workspace-v3'],
    ['nuget-before', 'nuget-after'],
    ['nuget-library-before', 'nuget-library-after'],
    ['python-workspace-2025', 'python-workspace-2026'],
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
    const pairs = row =>
      ['before', 'after']
        .filter(side => row[side])
        .map(side => ({from: model.entityRow[side].get(row[side].from), to: model.entityRow[side].get(row[side].to)}))
    // A card counts the dependents not connected to it: those it doesn't draw as cards, whichever edges are drawn, and
    // those whose edges primary paths leave out. Never one whose edge is drawn.
    const drawn = new Set(primary.model.relationships.flatMap(row => pairs(row).map(({from, to}) => `${from}>${to}`)))
    const expected = new Map([...every.hiddenDependents].map(([id, dependents]) => [id, new Set(dependents)]))
    for (const row of dropped) {
      for (const {from, to} of pairs(row)) {
        if (!drawn.has(`${from}>${to}`)) expected.set(to, new Set([...(expected.get(to) ?? []), from]))
      }
    }
    assert.deepEqual(new Map([...primary.hiddenDependents].map(([id, dependents]) => [id, new Set(dependents)])), expected)
    const cards = new Set(ids(primary))
    for (const [id, dependents] of every.hiddenDependents) {
      assert.ok(cards.has(id), id)
      for (const from of dependents) assert.ok(!cards.has(every.folded.get(from) ?? from), `${id} counts ${from}, a card`)
    }
    for (const [id, dependents] of primary.hiddenDependents) {
      for (const from of dependents) assert.ok(!drawn.has(`${from}>${id}`), `${id} counts ${from}, whose edge is drawn`)
    }
    // Every shown package but the roots still has a drawn edge into it.
    const into = new Set(primary.model.relationships.flatMap(row => pairs(row).map(({to}) => to)))
    for (const row of primary.model.entities) {
      if (!primary.roots.has(row.id) && every.model.relationships.some(edge => pairs(edge).some(({to}) => to === row.id))) {
        assert.ok(into.has(row.id), `${row.id} lost every edge into it`)
      }
    }
  }
  // With every package shown, Express 5 shares many: a third of the edges go, all of them range updates.
  const model = await compare(fixture('npm-workspace-v1'), fixture('npm-workspace-v2'))
  const every = dependencyView(model, scheduleSteps(model), 'all', 'all').model.relationships.length
  const primary = dependencyView(model, scheduleSteps(model), 'all', 'primary').model.relationships.length
  assert.ok(primary <= every * 0.75, `${primary} of ${every} edges drawn`)
})

test("primary paths keep a package's edges when leaving them out would leave it with none", async () => {
  // Two workspace members use one package: the second's only edge isn't on the package's primary path.
  const workspace = id => ({id, kind: 'workspace', label: id, data: {workspaceMember: true}})
  const uses = (from, to) => ({id: `${from}>${to}`, kind: 'depends-on', from, to})
  const entities = [...['workspace:a', 'workspace:b'].map(workspace), {id: 'package:shared', kind: 'external-package', label: 'shared'}]
  const relationships = [uses('workspace:a', 'package:shared'), uses('workspace:b', 'package:shared')]
  const view = dependencyView(extractionModel({protocolVersion: 0, schema: 'graph/v0', entities, relationships}), [], new Set(), 'primary')
  assert.deepEqual(
    view.model.relationships.map(row => row.id).toSorted(),
    relationships.map(row => row.id),
  )
  assert.equal(view.hiddenDependents.size, 0, 'no package counts a dependent whose edge is drawn')
  // Each revision on its own: an edge the second member gains (or loses) in one revision never stands in for the edge
  // it needs in the other.
  const graph = edges => ({
    protocolVersion: 0,
    schema: 'graph/v0',
    entities: [...entities, {id: 'package:new', kind: 'external-package', label: 'new'}],
    relationships: edges,
  })
  const gained = [...relationships, uses('workspace:b', 'package:new')]
  for (const [from, to] of [
    [relationships, gained],
    [gained, relationships],
  ]) {
    const model = await compare(graph(from), graph(to))
    const compared = dependencyView(model, scheduleSteps(model), new Set(), 'primary')
    assert.ok(
      compared.model.relationships.some(row => row.id === 'workspace:b>package:shared'),
      'the edge the second member needs where it has no other is kept',
    )
    assert.equal(compared.hiddenDependents.size, 0)
  }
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
  // A changed package keeps only the path that pulls it in first, from the workspace member that declares it, not the
  // fixtures that use that member.
  const bumped = comparisonModel(graph(relationships), graph(relationships), {
    protocolVersion: 0,
    changes: [],
    steps: [],
  })
  assert.deepEqual([...dependencyContext(bumped, new Set(['package:linkedom']))].toSorted(), [
    'workspace:mdx',
    'workspace:mdx>package:linkedom',
  ])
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
  // Only uv-crate-1, a workspace member, uses it: its path ends there.
  assert.deepEqual(laidOut(version, dependencyContext), [bumped.id, members[1].id].toSorted())
})

test('the Changes scope of a shared package bump draws the path to the fold that counts it, and counts the other direct dependencies', () => {
  // A Gemfile whose 16 direct gems all use stringio, as in a Dependabot bump of a shared transitive gem.
  const gem = (name, version) => ({id: `gem:${name}`, kind: 'external-package', label: name, data: {version}})
  const project = {id: 'project:Gemfile', kind: 'project', label: 'Gemfile'}
  const direct = Array.from({length: 16}, (_, index) => gem(`gem-${String(index).padStart(2, '0')}`, '1.0.0'))
  const uses = (from, to) => ({id: `${from.id}>${to.id}`, kind: 'depends-on', from: from.id, to: to.id})
  const relationships = [...direct.flatMap(item => [uses(project, item), uses(item, gem('stringio', ''))])]
  const graph = stringio => ({protocolVersion: 0, schema: 'graph/v0', entities: [project, ...direct, stringio], relationships})
  const model = comparisonModel(graph(gem('stringio', '3.1.1')), graph(gem('stringio', '3.1.2')), {
    protocolVersion: 0,
    changes: [
      {
        id: 'gem:stringio',
        collection: 'entities',
        before: ['gem:stringio'],
        after: ['gem:stringio'],
        status: 'modified',
        correspondence: 'exact',
      },
    ],
    steps: [{changes: ['gem:stringio']}],
  })
  const scope = changesScope(model, {query: '', changesOnly: true, ids: null})
  const shown = new Set([...scope.shown, ...dependencyContext(model, scope.changes)])
  const scoped = scopedModel(model, shown).model
  // One direct gem, the first that pulls stringio in, instead of all sixteen.
  assert.deepEqual(scoped.entities.map(row => row.id).toSorted(), ['gem:gem-00', 'gem:stringio', 'project:Gemfile'])
  // Its fold holds the change and says the other fifteen reach it too; a view of everything draws them, so says nothing.
  const view = dependencyView(scoped, scheduleSteps(scoped), new Set(), 'primary', model)
  assert.deepEqual(view.held.get('gem:gem-00'), 1)
  const reach = view.reach.get('transitive:gem:gem-00')
  assert.deepEqual([reach.labels, reach.dependents.size], [['stringio'], 15])
  assert.equal(dependencyView(model, scheduleSteps(model), new Set(), 'primary').reach.size, 0)
})

/**
 * A comparison of two synthetic dependency graphs, with each changed row its own step, and the dependency view of its
 * Changes scope (as the kit's shell narrows it, with the renderer's context) and of All.
 */
function sharedChildViews(before, after) {
  const changed = (id, collection) => {
    const [a, b] = [before, after].map(graph => JSON.stringify(graph[collection].find(row => row.id === id)))
    return a !== b
  }
  const changes = ['entities', 'relationships'].flatMap(collection =>
    after[collection]
      .filter(row => changed(row.id, collection))
      .map(row => ({id: row.id, collection, before: [row.id], after: [row.id], status: 'modified', correspondence: 'exact'})),
  )
  const model = comparisonModel(before, after, {protocolVersion: 0, changes, steps: changes.map(change => ({changes: [change.id]}))})
  const scope = changesScope(model, {query: '', changesOnly: true, ids: null})
  const scoped = scopedModel(model, new Set([...scope.shown, ...dependencyContext(model, scope.changes)])).model
  const pairs = view => view.model.relationships.map(row => `${(row.after ?? row.before).from}>${(row.after ?? row.before).to}`).toSorted()
  return {
    changes: dependencyView(scoped, scheduleSteps(scoped), new Set(), 'primary', model),
    all: dependencyView(model, scheduleSteps(model), new Set(), 'primary'),
    pairs,
  }
}

test('the Changes scope draws the edge from each drawn dependent of a shared package, and counts only those it leaves out', async () => {
  // As a Composer bump of brick/math that the framework, its database and its validation components each widen their
  // constraint for: each is drawn for its own change, and once drew no edge to math, which said `+2 dependents`.
  const project = {id: 'project:app', kind: 'project', label: 'app'}
  const pkg = id => ({id: `pkg:${id}`, kind: 'external-package', label: id, data: {version: '1.0.0'}})
  const requires = (from, to, constraint) => ({id: `${from}>${to}`, kind: 'depends-on', from, to, data: {constraint}})
  const [database, validation, other, math] = ['database', 'validation', 'other', 'math'].map(pkg)
  const graph = constraint => ({
    protocolVersion: 0,
    schema: 'graph/v0',
    entities: [project, database, validation, other, math],
    relationships: [
      ...[database, validation, other].map(item => requires(project.id, item.id, '^1')),
      ...[project, database, validation].map(item => requires(item.id, math.id, constraint)),
      // A dependent of math with no change of its own, which the Changes scope leaves out.
      requires(other.id, math.id, '^0.20'),
    ],
  })
  const {changes, all, pairs} = sharedChildViews(graph('^0.20'), graph('^0.20 || ^1.0'))
  assert.deepEqual(changes.model.entities.map(row => row.id).toSorted(), ['pkg:database', 'pkg:math', 'pkg:validation', 'project:app'])
  // Both ends drawn, so the edge is: every changed constraint, from each component that widens it.
  assert.deepEqual(pairs(changes), [
    'pkg:database>pkg:math',
    'pkg:validation>pkg:math',
    'project:app>pkg:database',
    'project:app>pkg:math',
    'project:app>pkg:validation',
  ])
  // The card counts only the dependent it leaves out.
  assert.deepEqual([...changes.hiddenDependents], [['pkg:math', ['pkg:other']]])
  // All keeps primary paths (the Every dependency toggle draws the rest): math counts the drawn dependents whose edges
  // it leaves out, so none reads as unrelated to it.
  for (const from of ['database', 'other', 'validation']) assert.ok(!pairs(all).includes(`pkg:${from}>pkg:math`), from)
  assert.deepEqual([...all.hiddenDependents], [['pkg:math', ['pkg:database', 'pkg:other', 'pkg:validation']]])
  // The edges it now draws route around the cards while the comparison plays, not only at its ends.
  const transition = await createGraphTransition(changes.model, changes.schedule, {orientation: 'horizontal'})
  assert.deepEqual(
    crossings(
      transition,
      Array.from({length: 101}, (_, index) => index / 100),
    ),
    [],
  )
})

test("a shared package's unchanged second parent keeps its edge in the Changes scope, and All counts it with the dependents it folds", () => {
  // As a Python bump of virtualenv that pre-commit uses: pre-commit is drawn for its own bump, but its unchanged
  // dependency on virtualenv isn't on virtualenv's primary path.
  const project = {id: 'project:app', kind: 'project', label: 'app'}
  const pkg = (id, version) => ({id: `pkg:${id}`, kind: 'external-package', label: id, data: {version}})
  const uses = (from, to) => ({id: `${from}>${to}`, kind: 'depends-on', from, to})
  const graph = version => ({
    protocolVersion: 0,
    schema: 'graph/v0',
    entities: [project, pkg('build', '1.0.0'), pkg('pre-commit', version), pkg('tool', '1.0.0'), pkg('virtualenv', version)],
    relationships: [
      ...['build', 'pre-commit', 'virtualenv'].map(id => uses(project.id, `pkg:${id}`)),
      uses('pkg:build', 'pkg:virtualenv'),
      uses('pkg:pre-commit', 'pkg:virtualenv'),
      // A transitive package, folded into build's summary card, that uses virtualenv too.
      uses('pkg:build', 'pkg:tool'),
      uses('pkg:tool', 'pkg:virtualenv'),
    ],
  })
  const {changes, all, pairs} = sharedChildViews(graph('20.0.0'), graph('21.0.0'))
  assert.deepEqual(changes.model.entities.map(row => row.id).toSorted(), ['pkg:pre-commit', 'pkg:virtualenv', 'project:app'])
  assert.ok(pairs(changes).includes('pkg:pre-commit>pkg:virtualenv'), pairs(changes).join(', '))
  assert.deepEqual([...changes.hiddenDependents], [['pkg:virtualenv', ['pkg:build', 'pkg:tool']]])
  // All draws build and pre-commit without their edges to virtualenv, and folds tool into build's summary: all three
  // are counted.
  assert.ok(!pairs(all).includes('pkg:pre-commit>pkg:virtualenv'))
  assert.deepEqual([...all.hiddenDependents], [['pkg:virtualenv', ['pkg:build', 'pkg:pre-commit', 'pkg:tool']]])
})

test("a changed package's path keeps its NuGet framework's project, and one no root reaches keeps its dependents", () => {
  const entity = (id, kind, label = id) => ({id, kind, label, data: {version: '1.0.0'}})
  const relate = (kind, from, to) => ({id: `${kind}:${from}>${to}`, kind, from, to})
  const graph = version => ({
    protocolVersion: 0,
    schema: 'graph/v0',
    entities: [
      {id: 'project:App', kind: 'project', label: 'App'},
      {id: 'target:net9.0', kind: 'target-framework', label: 'net9.0'},
      entity('pkg:Json', 'package'),
      {...entity('pkg:Native', 'package'), data: {version}},
      // Project references the lock file lists but no root declares: no root reaches them.
      entity('ref:Host', 'project-reference'),
      entity('ref:Core', 'project-reference'),
      {...entity('ref:Native', 'package'), data: {version}},
    ],
    relationships: [
      relate('targets', 'project:App', 'target:net9.0'),
      relate('direct-dependency', 'target:net9.0', 'pkg:Json'),
      relate('depends-on', 'pkg:Json', 'pkg:Native'),
      relate('depends-on', 'ref:Host', 'ref:Core'),
      relate('depends-on', 'ref:Core', 'ref:Native'),
    ],
  })
  const model = comparisonModel(graph('1.0.0'), graph('1.0.1'), {protocolVersion: 0, changes: [], steps: []})
  // The framework is drawn on its project's card, so the path keeps the project and what joins them.
  assert.deepEqual([...dependencyContext(model, new Set(['pkg:Native']))].toSorted(), [
    'depends-on:pkg:Json>pkg:Native',
    'direct-dependency:target:net9.0>pkg:Json',
    'pkg:Json',
    'project:App',
    'target:net9.0',
    'targets:project:App>target:net9.0',
  ])
  // No root reaches it, so it never folds: it keeps everything that depends on it.
  const unreached = [...dependencyContext(model, new Set(['ref:Native']))].filter(id => !id.includes('>')).toSorted()
  assert.deepEqual(unreached, ['ref:Core', 'ref:Host'])
  // The project folded onto its framework's card is connected to it: the card counts no dependent.
  const {changes} = sharedChildViews(graph('1.0.0'), graph('1.0.1'))
  assert.equal(changes.folded.get('project:App'), 'target:net9.0')
  assert.deepEqual([...changes.hiddenDependents], [])
})

test("a fold's note names its changed package when the name fits, and counts alone when it doesn't", () => {
  const dependents = new Set(['a', 'b'])
  assert.equal(reachNote({labels: ['stringio'], dependents}, 'en'), 'stringio: +2 dependents')
  assert.equal(reachNote({labels: ['@opentelemetry/instrumentation-http'], dependents}, 'en'), '+2 dependents')
  assert.equal(reachNote({labels: ['stringio', 'msgpack'], dependents}, 'en'), '+2 dependents')
})
