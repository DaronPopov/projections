import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import Ajv2020 from 'ajv/dist/2020.js'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {
  rowTitles,
  rowViolations,
  subjectRows,
  useProjection,
  verificationAnnotations,
  verificationSentence,
  verificationStatus,
  verificationView,
  violationItemsOf,
  violationsFilter,
} from '../dist/index.js'
import {RawDetails, SummaryBar, VerificationPanel, ViolationList} from '../dist/ui/index.js'

const entity = id => ({id, kind: 'package', label: id})
const relationship = (id, from, to) => ({id, kind: 'depends-on', from, to})
const extraction = {
  protocolVersion: 0,
  schema: 'graph/v0',
  entities: ['ui', 'api', 'db', 'cache'].map(entity),
  relationships: [relationship('ui->db', 'ui', 'db'), relationship('api->db', 'api', 'db'), relationship('db->api', 'db', 'api')],
}
const subject = {mode: 'extraction', extraction}

const evidence = (entities, relationships = []) => ({entities, relationships})
const result = (rule, body, violations, extra = {}) => ({
  rule,
  description: `The ${rule} rule.`,
  body,
  level: 'required',
  outcome: violations.length ? 'violation' : 'pass',
  coverage: 'complete',
  selected: 4,
  violations,
  enforcement: violations.some(violation => !violation.exception) ? 'fail' : 'pass',
  excepted: violations.filter(violation => violation.exception).length,
  unexcepted: violations.filter(violation => !violation.exception).length,
  staleExceptions: [],
  looseExceptions: [],
  movedExceptions: [],
  pointer: '/rules/0',
  takesExceptions: true,
  ...extra,
})
const verification = {
  format: 'projections.verification',
  version: 0,
  projection: 'p',
  revision: null,
  extraction: {digest: null, inputs: {}, canonicalInputs: true, completenessDeclared: false},
  rules: {path: '.github/projections/p/rules.yaml', digest: 'sha256:0'},
  exceptions: {current: true, recordedWith: null, extractor: null},
  selectors: {},
  enforcement: 'fail',
  results: [
    result('ui-never-uses-db', 'never', [
      {from: 'ui', to: 'db', message: '`ui` depends on `db` (ui-never-uses-db).', evidence: evidence(['ui', 'db'], ['ui->db'])},
    ]),
    result('no-cycles', 'no-cycles', [
      {
        members: ['api', 'db'],
        message: '`api` and `db` form a cycle (no-cycles).',
        evidence: evidence(['api', 'db'], ['api->db', 'db->api']),
      },
    ]),
    result('cache-is-labelled', 'must', [
      {
        entity: 'cache',
        message: '`cache` has no owner (cache-is-labelled).',
        evidence: evidence(['cache']),
        exception: '/rules/2/exceptions/0',
        reason: 'The cache is shared.',
      },
    ]),
    result('owners-known', 'must', [], {outcome: 'inconclusive', coverage: 'partial', missing: ['data.owner'], enforcement: 'warn'}),
  ],
}

const schemas = new URL('../../../schemas/', import.meta.url)
const validate = new Ajv2020({strict: true, strictTuples: false}).compile(
  JSON.parse(readFileSync(new URL('schemas/verification/v0.json', schemas), 'utf8')),
)
// Verification documents the rules evaluator made (packages/comparators/rules/tests/verifications.rs).
const made = JSON.parse(readFileSync(new URL('fixtures/verifications.json', schemas), 'utf8')).cases

function probe(options = {}) {
  let controller
  function Probe() {
    controller = useProjection({subject, projection: {id: 'p', title: 'P'}, verification, ...options})
    return null
  }
  renderToStaticMarkup(createElement(Probe))
  return controller
}

test('the hand-written verification documents here are valid ones', () => {
  assert.equal(validate(verification), true, JSON.stringify(validate.errors))
})

test('a verification reads as violations by item, across several items, and rules not judged', () => {
  const view = verificationView(verification)
  assert.equal(view.violations, 2)
  assert.equal(view.excepted, 1)
  // A cycle through several entities belongs to no single item; the never violation is the relationship's.
  assert.deepEqual(
    view.documentViolations.map(violation => violation.rule),
    ['no-cycles'],
  )
  assert.deepEqual(view.unjudged, [
    {rule: 'owners-known', description: 'The owners-known rule.', outcome: 'inconclusive', enforcement: 'warn', missing: ['data.owner']},
  ])
  assert.equal(verificationStatus(view), '2 rule violations')
  assert.equal(verificationSentence(view), '2 rule violations, 1 excepted, 1 rule inconclusive.')
  const passing = verificationView({...verification, enforcement: 'pass', results: [verification.results[2]]})
  assert.equal(verificationStatus(passing), 'Rules pass')
  assert.equal(verificationSentence(passing), 'Every rule passes, with 1 excepted rule violation.')
})

test('violations mark every item their evidence names: unexcepted for attention, only excepted subtly', () => {
  const marks = Object.fromEntries(
    verificationAnnotations(verificationView(verification)).map(({target, ...mark}) => [
      `${target.kind}:${target.id}`,
      {...mark, side: target.side},
    ]),
  )
  assert.deepEqual(marks['entity:db'], {count: 2, label: '2 rule violations', tone: 'attention', shape: 'diamond', side: 'after'})
  assert.deepEqual(marks['relationship:ui->db'], {count: 1, label: '1 rule violation', tone: 'attention', shape: 'diamond', side: 'after'})
  assert.deepEqual(marks['entity:cache'], {count: 1, label: '1 excepted rule violation', tone: 'subtle', shape: 'diamond', side: 'after'})
  const rows = subjectRows(subject)
  const db = rows.find(row => row.id === 'db')
  assert.deepEqual(
    rowViolations(verificationView(verification), db, subject).map(violation => violation.rule),
    ['ui-never-uses-db', 'no-cycles'],
  )
})

test('the controller merges the markers with the embedder’s, filters to violating items and lists an item’s rules', () => {
  const activated = []
  const controller = probe({
    annotations: [{target: {kind: 'entity', id: 'ui', side: 'after'}, count: 3, label: '3 comments'}],
    onAnnotationActivate: activation => activated.push(activation.rowId),
  })
  const marks = Object.fromEntries(controller.annotationMarks.map(mark => [mark.id, mark]))
  // A rule violation makes the marker a diamond, the embedder's comments with it; excepted ones are diamonds too.
  assert.deepEqual(marks.ui, {id: 'ui', count: 4, label: '3 comments, 1 rule violation', tone: 'attention', shape: 'diamond'})
  assert.equal(marks.cache.tone, 'subtle')
  assert.equal(marks.cache.shape, 'diamond')
  assert.deepEqual(controller.stage.annotations, controller.annotationMarks)
  // The embedder's own annotations stay its own.
  assert.equal(controller.annotationsFor('ui').length, 1)
  assert.deepEqual(controller.annotationsFor('db'), [])
  assert.deepEqual(controller.violatingRows.toSorted(), ['api', 'api->db', 'db', 'db->api', 'ui', 'ui->db'])
  assert.deepEqual(
    controller.violationsFor('cache').map(violation => [violation.rule, violation.excepted, violation.reason]),
    [['cache-is-labelled', true, 'The cache is shared.']],
  )
  // A marker only the verification drew selects its row without reporting an embedder annotation.
  controller.activateAnnotation('db')
  controller.activateAnnotation('ui')
  assert.deepEqual(activated, ['ui'])

  const filtered = probe({initialSummaryFilter: violationsFilter})
  assert.deepEqual(filtered.summaryFilter, violationsFilter)
  assert.deepEqual(
    filtered.visibleRows.map(row => row.id),
    ['ui', 'api', 'db', 'ui->db', 'api->db', 'db->api'],
  )
  assert.deepEqual(filtered.stage.filter.ids, ['ui', 'api', 'db', 'ui->db', 'api->db', 'db->api'])
  // Without a verification, the violations filter keeps every item.
  assert.equal(probe({verification: undefined, initialSummaryFilter: violationsFilter}).visibleRows.length, 7)
})

test('the summary bar counts the violations as a filter toggle, and the details and panel say the rules in words', () => {
  const controller = probe()
  const bar = renderToStaticMarkup(createElement(SummaryBar, {projection: controller}))
  assert.match(bar, /data-verification="fail"/u)
  assert.match(bar, /aria-pressed="false"[^>]*data-violations="2"[^>]*>.*?2 rule violations/u)
  assert.match(bar, /aria-label="Structural rules"/u)
  const details = renderToStaticMarkup(
    createElement(RawDetails, {projection: controller, row: controller.rows.find(row => row.id === 'cache')}),
  )
  assert.match(details, /Structural rules it breaks/u)
  assert.match(details, /data-rule="cache-is-labelled" data-excepted="true"/u)
  assert.match(details, /Excepted/u)
  assert.match(details, /Reason: The cache is shared\./u)
  const panel = renderToStaticMarkup(createElement(VerificationPanel, {verification: controller.verification}))
  assert.match(panel, /Structural rules: Fails/u)
  assert.match(panel, /Across several items.*data-rule="no-cycles"/u)
  assert.match(panel, /Not judged.*owners-known.*Inconclusive.*Not declared complete: <code[^>]*>data.owner<\/code>/u)
  const passing = probe({verification: {...verification, enforcement: 'pass', results: [verification.results[2]]}})
  const quiet = renderToStaticMarkup(createElement(SummaryBar, {projection: passing}))
  assert.doesNotMatch(quiet, /data-violations/u)
  assert.match(quiet, /aria-label="Structural rules: Rules pass"/u)
})

test('the panel lists every violation of an item, each offering the items it names, a relationship by its endpoints', () => {
  const view = verificationView(verification)
  assert.deepEqual(
    view.itemViolations.map(violation => violation.rule),
    ['ui-never-uses-db', 'cache-is-labelled'],
  )
  const rows = subjectRows(subject)
  const [ui] = view.itemViolations
  assert.deepEqual(
    violationItemsOf(subject, rows)(ui).map(item => [item.rowId, item.label]),
    [
      ['ui', 'ui'],
      ['db', 'db'],
    ],
  )
  // A violation naming only a relationship offers it, named by what it joins, not its label (a version range).
  const ranged = {
    ...subject,
    extraction: {...extraction, relationships: [{...relationship('ui->db', 'ui', 'db'), label: '^1.2.0'}]},
  }
  const rangedRows = subjectRows(ranged)
  const edge = {...ui, evidence: evidence([], ['ui->db'])}
  assert.deepEqual(
    violationItemsOf(ranged, rangedRows)(edge).map(item => [item.target, item.label]),
    [[{kind: 'relationship', id: 'ui->db', side: 'after'}, 'ui → db (depends-on), ^1.2.0']],
  )
  assert.equal(rowTitles(subject)(rows.find(row => row.id === 'ui->db')), 'ui → db (depends-on)')
  const selected = []
  const panel = renderToStaticMarkup(
    createElement(VerificationPanel, {
      verification: view,
      showing: {items: violationItemsOf(subject, rows), onShow: item => selected.push(item)},
    }),
  )
  assert.match(panel, /Violations.*data-rule="ui-never-uses-db".*aria-label="Show ui".*aria-label="Show db"/u)
  assert.match(panel, /data-rule="cache-is-labelled".*Reason: The cache is shared\..*aria-label="Show cache"/u)
})

test('stale and loose exceptions, and exceptions recorded for another extractor, keep the rules from reading as passing', () => {
  const stale = result('cache-is-labelled', 'must', [], {
    enforcement: 'fail',
    staleExceptions: ['/rules/0/exceptions/0', '/rules/0/exceptions/1'],
    movedExceptions: [{exception: '/rules/0/exceptions/1', renames: {cache: 'store'}}],
    looseExceptions: ['/rules/0/exceptions/2'],
  })
  const failing = verificationView({...verification, enforcement: 'fail', results: [stale]})
  assert.equal(validate(failing.document), true, JSON.stringify(validate.errors))
  assert.deepEqual(failing.exceptionProblems, [
    {rule: 'cache-is-labelled', exception: '/rules/0/exceptions/0', problem: 'stale'},
    {rule: 'cache-is-labelled', exception: '/rules/0/exceptions/1', problem: 'moved', renames: {cache: 'store'}},
    {rule: 'cache-is-labelled', exception: '/rules/0/exceptions/2', problem: 'loose'},
  ])
  assert.equal(verificationStatus(failing), '3 exceptions to update')
  assert.equal(verificationSentence(failing), '3 exceptions to update.')
  const controller = probe({verification: failing.document})
  const bar = renderToStaticMarkup(createElement(SummaryBar, {projection: controller}))
  assert.match(bar, /aria-label="Structural rules: 3 exceptions to update"/u)
  const panel = renderToStaticMarkup(createElement(VerificationPanel, {verification: failing}))
  assert.match(panel, /Structural rules: Fails/u)
  assert.match(panel, /data-exception="stale".*matches no violation/u)
  assert.match(panel, /data-exception="moved".*Moved.*declares renamed \(<code[^>]*>cache<\/code> → <code[^>]*>store<\/code>\)/u)
  assert.doesNotMatch(panel, /data-exception="moved"[\s\S]*?remove it[\s\S]*?data-exception="loose"/u)
  assert.match(panel, /data-exception="loose".*is above the violations it covers/u)

  const message = 'The exceptions were recorded against graph 1, and this extraction was made by graph 2.'
  const outdated = verificationView({
    ...verification,
    enforcement: 'warn',
    exceptions: {current: false, recordedWith: null, extractor: null, message},
    results: [verification.results[2]],
  })
  assert.equal(validate(outdated.document), true, JSON.stringify(validate.errors))
  assert.equal(verificationStatus(outdated), 'Exceptions need re-recording')
  assert.equal(verificationSentence(outdated), '1 excepted, exceptions need re-recording.')
  assert.match(renderToStaticMarkup(createElement(VerificationPanel, {verification: outdated})), /data-exceptions-outdated="">.*graph 1/u)
  // Failing for no reason the document names, the rules still don't read as passing.
  const bare = verificationView({...verification, enforcement: 'fail', results: []})
  assert.equal(verificationStatus(bare), 'Rules fail')
  assert.equal(verificationSentence(bare), 'Rules fail.')
})

test('the violations toggle stays, pressed, while its filter is on and no item breaks a rule', () => {
  const clean = {...verification, enforcement: 'pass', results: [verification.results[2]]}
  const controller = probe({verification: clean, initialSummaryFilter: violationsFilter})
  assert.deepEqual(controller.violatingRows, [])
  const bar = renderToStaticMarkup(createElement(SummaryBar, {projection: controller}))
  assert.match(bar, /class="[^"]*ph-violations-toggle[^"]*" aria-pressed="true"/u)
})

test('a verification the rules evaluator made reads with its moved exception and why each match was rejected', () => {
  const view = verificationView(made.exceptions)
  assert.deepEqual(
    view.exceptionProblems.map(({rule, exception, problem}) => [rule, exception, problem]),
    [
      ['ui-never-uses-db', '/rules/0/exceptions/2', 'stale'],
      ['ui-never-uses-db', '/rules/0/exceptions/3', 'moved'],
      ['few-dependencies', '/rules/2/exceptions/0', 'loose'],
    ],
  )
  const rejected = [...view.byItem.values()].flat().filter(violation => violation.rejected)
  assert.deepEqual(
    new Set(rejected.map(violation => violation.rejected)),
    new Set([
      "The entry at `/rules/0/exceptions/1` matches but doesn't accept it: a relationship of the violation is outside the entry's `via`.",
      "The entry at `/rules/1/exceptions/0` matches but doesn't accept it: 2 violations on `api`, more than the budget of 1.",
    ]),
  )
  const panel = renderToStaticMarkup(createElement(VerificationPanel, {verification: view}))
  assert.match(panel, /data-exception="moved".*<code[^>]*>ui-old<\/code> → <code[^>]*>ui-dashboard<\/code>.*keeping its reason/u)
  const list = renderToStaticMarkup(createElement(ViolationList, {violations: view.byItem.get('entity\u0000api'), label: 'api'}))
  assert.match(list, /matches but doesn&#x27;t accept it: 2 violations on <code[^>]*>api<\/code>, more than the budget of 1\./u)
  // Exceptions judged against another identity version find none to update, and say why.
  const outdated = verificationView(made['outdated-exceptions'])
  assert.deepEqual(outdated.exceptionProblems, [])
  assert.match(outdated.exceptionsOutdated, /recorded against \x60workspace-dependencies\x60 identity version 1/u)
})

test("a renderer that doesn't declare annotation shapes is sent its markers without them, live and on replay", async () => {
  const {marksFor, replay} = await import('../dist/frame/replay.js')
  const marks = [
    {id: 'ui', count: 1, tone: 'attention', shape: 'diamond'},
    {id: 'docs', count: 2},
  ]
  const older = {changeHighlighting: 'none', annotations: true}
  assert.deepEqual(marksFor(marks, older), [
    {id: 'ui', count: 1, tone: 'attention'},
    {id: 'docs', count: 2},
  ])
  assert.deepEqual(marksFor(marks, {...older, annotationShapes: true}), marks)
  const state = {
    init: {mode: 'extraction', extraction},
    generation: 1,
    options: {},
    selection: null,
    selectionPath: undefined,
    marks,
    hovered: null,
    filtering: undefined,
  }
  const sent = replay(state, older).find(message => message.type === 'annotations')
  assert.equal(sent.items[0].shape, undefined)
})
