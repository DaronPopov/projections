import {test} from 'node:test'
import assert from 'node:assert/strict'
import {edgeLabels, labelText, lineSpline, placeEdgeLabels, straightRuns} from '../dist/index.js'

// Two cards joined by two kinds (an Aspire front end that references and waits for its API), and a third relationship.
const edges = [
  {key: 'r', fromId: 'web', toId: 'api', kind: 'references', change: 'modified', fields: [{key: 'conditional', after: 'true'}]},
  {key: 'w', fromId: 'web', toId: 'api', kind: 'waits-for', change: 'unchanged'},
  {key: 'd', fromId: 'api', toId: 'db', kind: 'references', change: 'added'},
]
const context = {
  comparing: true,
  kinds: 2,
  kindsShown: false,
  kindsBetween: (from, to) => (from === 'web' && to === 'api' ? 2 : 1),
}
const study = (scope, parallel = 'each', fallback = 'tooltip') => ({scope, parallel, fallback})
const texts = result => Object.fromEntries(result.labels.map(label => [label.key, labelText(label)]))

test('each scope labels what its rule names, and no more', () => {
  assert.deepEqual(texts(edgeLabels(edges, study('off'), context)), {})
  assert.deepEqual(texts(edgeLabels(edges, study('minimal'), context)), {r: 'references', w: 'waits for'})
  assert.deepEqual(texts(edgeLabels(edges, study('needed'), context)), {r: 'references', w: 'waits for', d: 'references'})
  assert.deepEqual(texts(edgeLabels(edges, study('comparisons'), context)), {
    r: 'references · + conditional: true',
    w: 'waits for',
    d: '+ references',
  })
  // A drawing that colors each kind, with a legend, names only its parallel pairs where needed.
  assert.deepEqual(texts(edgeLabels(edges, study('needed'), {...context, kindsShown: true})), {r: 'references', w: 'waits for'})
})

test('one label names both kinds of a parallel pair, drawn by the first relationship, each in its own tone', () => {
  const result = edgeLabels(edges, study('comparisons', 'one'), context)
  assert.deepEqual(texts(result), {r: 'references · + conditional: true · waits for', d: '+ references'})
  // A change both made alike is said once, after both kinds.
  const alike = edges.map(edge => (edge.key === 'w' ? {...edge, change: 'modified', fields: edges[0].fields} : edge))
  assert.equal(texts(edgeLabels(alike, study('comparisons', 'one'), context)).r, 'references · waits for · + conditional: true')
  assert.deepEqual([...result.merged], ['w'])
  const pair = result.labels.find(label => label.key === 'r')
  assert.deepEqual(pair.members, ['r', 'w'])
  assert.equal(pair.parts.at(-1).tone, 'muted', 'the unchanged kind stays muted beside the changed one')
  assert.equal(pair.marker, 'R·W')
})

const card = (x, y, width = 100, height = 40) => ({x, y, width, height})
const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

test('a label sits on its longest straight run, clear of every card and every other label', () => {
  const long = [...lineSpline({x: 0, y: 0}, {x: 0, y: 20}), ...lineSpline({x: 0, y: 20}, {x: 0, y: 200}).slice(1)]
  assert.equal(straightRuns(long).length, 1, 'collinear segments form one run')
  const {labels} = edgeLabels(edges, study('needed', 'each'), context)
  const routes = new Map([
    ['r', long],
    ['w', lineSpline({x: 150, y: 0}, {x: 150, y: 200})],
    ['d', lineSpline({x: 300, y: 0}, {x: 300, y: 200})],
  ])
  const cards = [card(-50, -40), card(-50, 200), card(240, 90, 120, 20)]
  const {placed, hidden} = placeEdgeLabels(
    labels.map(label => ({label, route: routes.get(label.key)})),
    {cards, lines: routes},
    'tooltip',
  )
  assert.deepEqual(hidden, [])
  for (const one of placed) {
    assert.ok(!cards.some(box => overlaps(one.box, box)), `${one.label.key} overlaps a card`)
    assert.ok(!placed.some(other => other !== one && overlaps(one.box, other.box)), `${one.label.key} overlaps a label`)
    assert.ok(Math.abs(one.centre.x - routes.get(one.label.key)[0].x) < 0.5, `${one.label.key} is off its route`)
  }
})

test('a label with no room falls back to its marker, or is left out, and is never shrunk', () => {
  const {labels} = edgeLabels(edges.slice(0, 1), study('minimal'), context)
  const short = new Map([['r', lineSpline({x: 0, y: 0}, {x: 0, y: 40})]])
  const request = [{label: labels[0], route: short.get('r')}]
  // The cards beside the run leave room for the 16-unit marker, not for the pill as wide as its text.
  const marker = placeEdgeLabels(request, {cards: [card(-70, 6, 52, 28), card(18, 6, 52, 28)], lines: short}, 'marker')
  assert.deepEqual(
    marker.placed.map(one => one.shape),
    ['marker'],
  )
  const crowded = [card(-200, 2, 400, 36)]
  assert.deepEqual(
    placeEdgeLabels(request, {cards: crowded, lines: short}, 'marker').hidden.map(label => label.key),
    ['r'],
  )
  assert.deepEqual(placeEdgeLabels(request, {cards: [], lines: short}, 'tooltip').placed.length, 1)
})

test('a label on an S-bend sits on its curve, and never covers another line or crosses a boundary outline', () => {
  const {labels} = edgeLabels(edges.slice(0, 1), study('minimal'), context)
  // An S-bend from (0, 0) to (60, 120), with no straight run.
  const bend = [
    {x: 0, y: 0},
    {x: 0, y: 60},
    {x: 60, y: 60},
    {x: 60, y: 120},
  ]
  const request = [{label: labels[0], route: bend}]
  const [placed] = placeEdgeLabels(request, {cards: [], lines: new Map([['r', bend]])}, 'tooltip').placed
  assert.ok(placed && Math.abs(placed.centre.x - 30) < 10 && Math.abs(placed.centre.y - 60) < 10, 'it sits near the bend middle')
  const across = new Map([
    ['r', bend],
    ['other', lineSpline({x: 30, y: -100}, {x: 30, y: 220})],
  ])
  assert.deepEqual(placeEdgeLabels(request, {cards: [], lines: across}, 'tooltip').placed, [], 'another line runs through every place')
  const outline = {x: 20, y: -50, width: 200, height: 220}
  const kept = placeEdgeLabels(request, {cards: [], lines: new Map([['r', bend]]), outlines: [outline]}, 'tooltip').placed
  for (const one of kept) assert.ok(one.box.x >= outline.x || one.box.x + one.box.width <= outline.x, 'it straddles the outline')
})

test("a kind's declared label names it, as code, rather than words made from its identifier", () => {
  const declared = {references: {text: 'WithReference', code: true}, 'waits-for': {text: 'WaitFor', code: true}}
  const alike = edges.map(edge => (edge.key === 'w' ? {...edge, change: 'modified', fields: edges[0].fields} : edge))
  const result = edgeLabels(alike, study('comparisons', 'one'), {...context, kindLabel: kind => declared[kind]})
  const pair = result.labels.find(label => label.key === 'r')
  assert.equal(labelText(pair), 'WithReference · WaitFor · + conditional: true')
  assert.deepEqual(
    pair.parts.filter(part => part.code).map(part => part.text),
    ['WithReference', 'WaitFor'],
    'the declared labels are code; the change is not',
  )
  assert.equal(labelText(result.labels.find(label => label.key === 'd')), '+ WithReference')
})
