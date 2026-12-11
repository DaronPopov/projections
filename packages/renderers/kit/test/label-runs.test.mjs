import {test} from 'node:test'
import assert from 'node:assert/strict'
import {
  cardLabelLines,
  cardLabelRuns,
  cardLabelWidth,
  cardTextMetrics,
  comparisonModel,
  cutRuns,
  graphCardWidth,
  labelRunLines,
  labelRunsCardWidth,
  labelRunsWidth,
  rowLabelRuns,
} from '../dist/index.js'
import {compare, extraction} from './engine.mjs'

const code = text => ({text, format: 'code'})
const words = text => ({text, format: 'text'})
const text = lines => lines.map(line => line.map(run => run.text).join(''))

test('a row keeps one font per run across its revisions, and code where their formats differ', async () => {
  const graph = items =>
    extraction(
      'graph/v0',
      Object.entries(items).map(([id, item]) => ({id, kind: 'task', ...item})),
    )
  const before = graph({
    words: {label: 'Clean Log Directory', labelFormat: 'text'},
    route: {label: 'GET /users', labelParts: [words('GET '), code('/users')]},
    renamed: {label: 'src/app/main.ts'},
    undeclared: {label: 'Refresh upcoming and missing episodes'},
  })
  const after = graph({
    words: {label: 'Clean Cache Directory', labelFormat: 'text'},
    route: {label: 'GET /orders', labelParts: [words('GET '), code('/orders')]},
    renamed: {label: 'Handles the payload for embeds', labelFormat: 'text'},
    undeclared: {label: 'Refresh upcoming and missing episodes'},
  })
  const model = comparisonModel(before, after, await compare(before, after))
  const runs = rowLabelRuns(model)
  const sides = id => {
    const row = model.entities.find(item => item.id === id)
    return [row.before, row.after].map(runs)
  }
  assert.deepEqual(sides('words'), [[words('Clean Log Directory')], [words('Clean Cache Directory')]])
  assert.deepEqual(sides('route'), [
    [words('GET '), code('/users')],
    [words('GET '), code('/orders')],
  ])
  // A path renamed to a sentence keeps one font for both names: code, as one of them is.
  assert.deepEqual(sides('renamed'), [[code('src/app/main.ts')], [code('Handles the payload for embeds')]])
  // Nothing reads the words: an undeclared label is code, however it reads.
  assert.deepEqual(sides('undeclared')[1], [code('Refresh upcoming and missing episodes')])
  // The renderer's own prose cards are words whole.
  const card = cardLabelRuns({prose: entity => entity.id === 'undeclared', labelRuns: runs})
  assert.deepEqual(card(model.after.entities.find(entity => entity.id === 'undeclared')), [words('Refresh upcoming and missing episodes')])
})

test('runs of one format lay out as a card label in that font always did', () => {
  const label = 'Microsoft.Extensions.Logging.Abstractions'
  for (const [format, advance] of [
    ['code', cardTextMetrics.monoAdvance],
    ['text', cardTextMetrics.labelAdvance],
  ]) {
    for (const [room, lines] of [
      [120, 1],
      [120, 3],
      [400, 2],
    ]) {
      const characters = Math.floor(room / advance)
      assert.deepEqual(text(labelRunLines([{text: label, format}], room, lines)), cardLabelLines(label, characters, lines))
      assert.equal(
        labelRunsCardWidth([{text: label, format}], room, lines),
        cardLabelWidth(label, format === 'code' ? 'mono' : 'label', characters, lines),
      )
    }
  }
})

test('mixed runs keep each run in its font, wrap between pieces and are cut short at either end', () => {
  const runs = [words('Run '), code('user.profile.id'), words(' nightly')]
  assert.equal(labelRunsWidth(runs), 12 * cardTextMetrics.labelAdvance + 15 * cardTextMetrics.monoAdvance)
  const whole = labelRunsWidth(runs)
  assert.deepEqual(labelRunLines(runs, whole, 1), [runs])
  // Wrapped: each line's runs keep their formats, and the lines join to the label.
  const wrapped = labelRunLines(runs, 100, 3)
  assert.ok(wrapped.length > 1)
  assert.equal(text(wrapped).join(''), 'Run user.profile.id nightly')
  for (const line of wrapped) {
    for (const run of line) assert.ok(runs.some(original => original.format === run.format && original.text.includes(run.text)))
  }
  // Cut at the end: the start stays, an ellipsis takes the cut character's font.
  const end = cutRuns(runs, 100)
  assert.equal(end[0].text, 'Run ')
  assert.ok(end.at(-1).text.endsWith('…'))
  assert.ok(labelRunsWidth(end) <= 100)
  // Cut at the start: the end stays.
  const start = cutRuns(runs, 100, 1, 'start')
  assert.ok(start[0].text.startsWith('…'))
  assert.equal(start.at(-1).text, ' nightly')
  assert.ok(labelRunsWidth(start) <= 100)
  // More lines than allowed: the last is cut short.
  const two = labelRunLines([words('Run '), code('user.profile.identifier.value'), words(' every night')], 90, 2)
  assert.equal(two.length, 2)
  assert.ok(two[1].at(-1).text.endsWith('…'))
})

test('a cut reserves its ellipsis in the font of the run it lands in, and never overflows its room', () => {
  // Text then code: after `GET ` (28) only 7 units are left, too few for a code ellipsis (7.5), so the cut moves back
  // into the text run and its ellipsis is drawn, and measured, in that run's font.
  const route = [words('GET '), code('/users')]
  const tight = cutRuns(route, 35)
  assert.deepEqual(tight, [words('GET…')])
  assert.ok(labelRunsWidth(tight) <= 35)
  // Code then text: the cut lands in the text run, whose ellipsis fits in the room left after the code.
  const nightly = [code('/users'), words(' nightly')]
  const sans = cutRuns(nightly, 60)
  assert.deepEqual(sans, [code('/users'), words(' …')])
  assert.ok(labelRunsWidth(sans) <= 60)
  // Every room either run order can be cut to, at either end, fits.
  for (const runs of [route, nightly]) {
    for (const cut of ['end', 'start']) {
      for (let room = 2 * cardTextMetrics.monoAdvance; room < labelRunsWidth(runs); room += 0.5) {
        assert.ok(labelRunsWidth(cutRuns(runs, room, 1, cut)) <= room, `${cut} cut of ${text([runs])} in ${room}`)
      }
    }
  }
})

test('a card is as wide as its mixed label needs, each run in its font', () => {
  const route = {id: 'r', kind: 'route', label: 'GET /users', labelParts: [words('GET '), code('/users')]}
  const row = {id: 'r', after: route, status: 'unchanged'}
  const mixed = graphCardWidth(row, {
    labelRuns: rowLabelRuns({entities: [row], entityRow: {before: new Map(), after: new Map()}, before: {}, after: {}}),
  })
  const allCode = graphCardWidth(row)
  assert.ok(mixed <= allCode)
})
