import {test} from 'node:test'
import assert from 'node:assert/strict'
import {declaredKindLabels, edgeLabels, kindsAmbiguous, labelText, lineSpline, placeEdgeLabels, straightRuns} from '../dist/index.js'

// Two cards joined by two kinds (an Aspire front end that references and waits for its API), and a third relationship.
const edges = [
  {key: 'r', fromId: 'web', toId: 'api', kind: 'references', change: 'unchanged'},
  {key: 'w', fromId: 'web', toId: 'api', kind: 'waits-for', change: 'modified'},
  {key: 'd', fromId: 'api', toId: 'db', kind: 'references', change: 'added'},
]
const aspire = {before: {vocabularies: ['aspire/v0']}, after: {vocabularies: ['aspire/v0']}}
const context = {
  comparing: true,
  kindsBetween: (from, to) => (from === 'web' && to === 'api' ? 2 : 1),
  kindLabel: declaredKindLabels(aspire),
}
const texts = result => Object.fromEntries(result.labels.map(label => [label.key, labelText(label)]))

test('only two cards joined by more than one kind of relationship are ambiguous', () => {
  assert.equal(kindsAmbiguous(0), false)
  assert.equal(kindsAmbiguous(1), false)
  assert.equal(kindsAmbiguous(2), true)
  assert.equal(kindsAmbiguous(3), true)
})

test('an ambiguous pair that changed alike is one route with one label naming each kind, and every other relationship has none', () => {
  const alike = edges.map(edge => ({...edge, change: edge.key === 'd' ? 'added' : 'modified'}))
  const result = edgeLabels(alike, context)
  assert.deepEqual(texts(result), {r: 'references · waits for'})
  assert.deepEqual([...result.merged], ['w'])
  const [label] = result.labels
  assert.deepEqual(label.members, ['r', 'w'])
  assert.deepEqual(
    label.parts.map(part => part.tone),
    ['modified', 'muted', 'modified'],
    'the kinds in their change hue, the separator muted',
  )
  // Outside the diff every kind is muted: animated, the arrows' emphasis says what changed.
  assert.ok(edgeLabels(alike, {...context, comparing: false}).labels[0].parts.every(part => part.tone === 'muted'))
})

test("relationships of a pair that changed differently keep a route and a label each, so neither takes the other's change", () => {
  // The reference is unchanged and the wait modified: one arrow would draw the reference as modified too.
  const result = edgeLabels(edges, context)
  assert.deepEqual(texts(result), {r: 'references', w: 'waits for'})
  assert.deepEqual([...result.merged], [])
  assert.deepEqual(
    result.labels.map(label => label.parts.map(part => part.tone)),
    [['muted'], ['modified']],
  )
})

test("a kind's words come only from a declared vocabulary, never from its identifier", () => {
  assert.equal(declaredKindLabels(aspire)('waits-for'), 'waits for')
  assert.equal(declaredKindLabels({after: {vocabularies: ['dependency-injection/v0']}})('waits-for'), undefined)
  assert.equal(declaredKindLabels({after: {vocabularies: ['not-a-vocabulary/v0']}})('references'), undefined)
  // A pair no vocabulary names keeps a route each, and no label.
  const unnamed = edgeLabels(edges, {...context, kindLabel: declaredKindLabels({})})
  assert.deepEqual(unnamed.labels, [])
  assert.deepEqual([...unnamed.merged], [])
})

const card = (x, y, width = 100, height = 40) => ({x, y, width, height})
const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
const label = (key, text) => ({key, members: [key], parts: [{text, tone: 'muted'}]})

test('a label sits on its longest straight run, clear of every card and every other label', () => {
  const long = [...lineSpline({x: 0, y: 0}, {x: 0, y: 20}), ...lineSpline({x: 0, y: 20}, {x: 0, y: 200}).slice(1)]
  assert.equal(straightRuns(long).length, 1, 'collinear segments form one run')
  const routes = new Map([
    ['a', long],
    ['b', lineSpline({x: 150, y: 0}, {x: 150, y: 200})],
  ])
  const cards = [card(-50, -40), card(-50, 200), card(240, 90, 120, 20)]
  const {placed, hidden} = placeEdgeLabels(
    [...routes].map(([key, route]) => ({label: label(key, 'references · waits for'), route})),
    {cards, lines: routes},
  )
  assert.deepEqual(hidden, [])
  for (const one of placed) {
    assert.ok(!cards.some(box => overlaps(one.box, box)), `${one.label.key} overlaps a card`)
    assert.ok(!placed.some(other => other !== one && overlaps(one.box, other.box)), `${one.label.key} overlaps a label`)
    assert.ok(Math.abs(one.centre.x - routes.get(one.label.key)[0].x) < 0.5, `${one.label.key} is off its route`)
  }
})

test('a label with no room is left out, never shrunk, and one left out at either end of a transition stays out', () => {
  const short = new Map([['a', lineSpline({x: 0, y: 0}, {x: 0, y: 40})]])
  const request = [{label: label('a', 'references · waits for'), route: short.get('a')}]
  assert.deepEqual(
    placeEdgeLabels(request, {cards: [card(-200, 2, 400, 36)], lines: short}).hidden.map(one => one.key),
    ['a'],
  )
  assert.equal(placeEdgeLabels(request, {cards: [], lines: short}).placed.length, 1)
  assert.deepEqual(placeEdgeLabels(request, {cards: [], lines: short, hidden: new Set(['a'])}).placed, [])
})

test('a label on an S-bend sits on its curve, and never covers another line or crosses a boundary outline', () => {
  // An S-bend from (0, 0) to (60, 120), with no straight run.
  const bend = [
    {x: 0, y: 0},
    {x: 0, y: 60},
    {x: 60, y: 60},
    {x: 60, y: 120},
  ]
  const request = [{label: label('a', 'waits for'), route: bend}]
  const [placed] = placeEdgeLabels(request, {cards: [], lines: new Map([['a', bend]])}).placed
  assert.ok(placed && Math.abs(placed.centre.x - 30) < 10 && Math.abs(placed.centre.y - 60) < 10, 'it sits near the bend middle')
  const across = new Map([
    ['a', bend],
    ['other', lineSpline({x: 30, y: -100}, {x: 30, y: 220})],
  ])
  assert.deepEqual(placeEdgeLabels(request, {cards: [], lines: across}).placed, [], 'another line runs through every place')
  const outline = {x: 20, y: -50, width: 200, height: 220}
  const kept = placeEdgeLabels(request, {cards: [], lines: new Map([['a', bend]]), outlines: [outline]}).placed
  for (const one of kept) assert.ok(one.box.x >= outline.x || one.box.x + one.box.width <= outline.x, 'it straddles the outline')
})

test('a wide label fits on a short route running across it, keeping clear of its ends only along the route', () => {
  // A route between two layers of cards 100 units apart, with a small jog (no straight run), and a pill wider than the
  // route is long.
  const jog = [
    {x: 0, y: 0},
    {x: 0, y: 50},
    {x: 6, y: 50},
    {x: 6, y: 100},
  ]
  const request = [{label: label('a', 'references · waits for'), route: jog}]
  const cards = [card(-50, -40), card(-44, 100)]
  const {placed, hidden} = placeEdgeLabels(request, {cards, lines: new Map([['a', jog]])})
  assert.deepEqual(hidden, [])
  assert.ok(placed[0].box.width > 100, 'the pill is wider than the route is long')
  assert.ok(!cards.some(box => overlaps(placed[0].box, box)), 'it overlaps a card')
})
