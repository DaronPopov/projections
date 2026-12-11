import {test} from 'node:test'
import assert from 'node:assert/strict'
import {balancedWrap, greedyWrap, isOpaqueHash, joinedRuns, textSegments, wrapText} from '../dist/index.js'

const topHeavy = widths => widths.every((width, index) => index === 0 || widths[index - 1] >= width)
const order = lines => lines.flat()

test('a row that fits stays one line', () => {
  const wrap = balancedWrap([40, 50, 60], 8, 500)
  assert.deepEqual(wrap.lines, [[0, 1, 2]])
  assert.deepEqual(wrap.widths, [166])
})

test('two lines balance instead of leaving orphans, the top line never shorter', () => {
  // Greedy at 600 takes eleven 50s and leaves two orphans; balanced keeps two lines, seven over six.
  const widths = Array.from({length: 13}, () => 50)
  assert.deepEqual(
    greedyWrap(widths, 4, 600).map(line => line.length),
    [11, 2],
  )
  const wrap = balancedWrap(widths, 4, 600)
  assert.deepEqual(
    wrap.lines.map(line => line.length),
    [7, 6],
  )
  assert.ok(topHeavy(wrap.widths))
  assert.deepEqual(
    order(wrap.lines),
    widths.map((_, index) => index),
  )
})

test('three lines stay three, top-heavy and as even as greedy order allows', () => {
  const widths = [110, 100, 105, 95, 100, 90, 95, 100, 90, 85, 95, 80]
  const greedy = greedyWrap(widths, 8, 560)
  assert.deepEqual(
    greedy.map(line => line.length),
    [5, 5, 2],
  )
  const wrap = balancedWrap(widths, 8, 560)
  assert.equal(wrap.lines.length, greedy.length)
  assert.equal(wrap.lines.length, 3)
  assert.ok(topHeavy(wrap.widths), `top-heavy: ${wrap.widths}`)
  assert.ok(
    Math.max(...wrap.widths) <=
      Math.max(...greedy.map(line => line.reduce((sum, index) => sum + widths[index], 0) + 8 * (line.length - 1))),
  )
  assert.deepEqual(
    wrap.lines.map(line => line.length),
    [4, 4, 4],
  )
  assert.deepEqual(
    order(wrap.lines),
    widths.map((_, index) => index),
  )
})

test('a single item wider than the room gets a line of its own', () => {
  const wrap = balancedWrap([40, 900, 40], 8, 300)
  assert.deepEqual(wrap.lines, [[0], [1], [2]])
  const alone = balancedWrap([900], 8, 300)
  assert.deepEqual(alone.lines, [[0]])
})

test('when greedy order forces a longer later line, a top-heavy break set wins if one exists, else the narrowest', () => {
  // Every top-heavy break set into the same number of lines, by brute force, to compare against.
  const lineWidths = (widths, gap, lines) =>
    lines.map(line => line.reduce((sum, index) => sum + widths[index], 0) + gap * (line.length - 1))
  const splits = (n, count, start = 0) =>
    count === 1
      ? [[Array.from({length: n - start}, (_, index) => start + index)]]
      : Array.from({length: n - start - count + 1}, (_, offset) => start + offset + 1).flatMap(end =>
          splits(n, count - 1, end).map(rest => [Array.from({length: end - start}, (_, index) => start + index), ...rest]),
        )
  let checked = 0
  for (let seed = 1; seed < 400; seed++) {
    let state = seed
    const random = () => (state = (state * 48271) % 2147483647) / 2147483647
    const widths = Array.from({length: 4 + (seed % 6)}, () => Math.round(20 + random() * 160))
    const room = Math.max(...widths) + Math.round(random() * 300)
    const wrap = balancedWrap(widths, 8, room)
    assert.deepEqual(
      order(wrap.lines),
      widths.map((_, index) => index),
    )
    const fitting = splits(widths.length, wrap.lines.length).filter(lines =>
      lineWidths(widths, 8, lines).every((width, index) => width <= room || lines[index].length === 1),
    )
    const heavy = fitting.filter(lines => topHeavy(lineWidths(widths, 8, lines)))
    if (heavy.length) {
      assert.ok(topHeavy(wrap.widths), `seed ${seed}: ${widths} in ${room} gave ${wrap.widths}`)
      const narrowest = Math.min(...heavy.map(lines => Math.max(...lineWidths(widths, 8, lines))))
      assert.ok(Math.max(...wrap.widths) <= narrowest + 1e-6, `seed ${seed}: widest line ${Math.max(...wrap.widths)} > ${narrowest}`)
      checked++
    }
  }
  assert.ok(checked > 100)
  // [30, 30, 30, 200] can't be top-heavy in two lines: the narrowest break set is used.
  assert.deepEqual(balancedWrap([30, 30, 30, 200], 10, 260).widths, [110, 200])
})

test('narrowing the room adds a line only when the items no longer fit, and the result stays balanced', () => {
  const widths = Array.from({length: 9}, () => 60)
  const wide = balancedWrap(widths, 8, 700)
  const narrow = balancedWrap(widths, 8, 400)
  assert.equal(wide.lines.length, 1)
  assert.equal(narrow.lines.length, 2)
  assert.deepEqual(
    narrow.lines.map(line => line.length),
    [5, 4],
  )
  const narrower = balancedWrap(widths, 8, 200)
  assert.equal(narrower.lines.length, 3)
  assert.deepEqual(
    narrower.lines.map(line => line.length),
    [3, 3, 3],
  )
})

test('a run of separators in a segment is a part of its own, set whole', () => {
  assert.deepEqual(textSegments('--body-file').map(joinedRuns), [
    [{text: '--', joined: true}],
    [{text: 'body-', joined: false}],
    [{text: 'file', joined: false}],
  ])
  assert.deepEqual(joinedRuns('Foo::'), [
    {text: 'Foo', joined: false},
    {text: '::', joined: true},
  ])
  assert.deepEqual(joinedRuns('__init__'), [
    {text: '__', joined: true},
    {text: 'init', joined: false},
    {text: '__', joined: true},
  ])
  // A single separator, or none, leaves the segment one part.
  assert.deepEqual(joinedRuns('body-'), [{text: 'body-', joined: false}])
  assert.deepEqual(joinedRuns(''), [{text: '', joined: false}])
})

test('a space or line break lets the next line start, even with a separator', () => {
  assert.deepEqual(textSegments('run --flag'), ['run ', '--', 'flag'])
  assert.deepEqual(textSegments('longcommandname\n--flag'), ['longcommandname\n', '--', 'flag'])
})

test('the hash rule: a digest is one token, cut only past a whole line, at a stable start', () => {
  const digest = '6c415b0ea1c1d843a782fcc27976fefa1cc9032eb17e997cf94a1ba400f5d24b'
  assert.equal(isOpaqueHash(digest), true)
  assert.equal(isOpaqueHash(`${digest},`), true)
  // A closing bracket or quote after it, as `hashRuns` reads it: still a hash, cut at the same stable start.
  assert.equal(isOpaqueHash(`${digest})`), true)
  assert.equal(isOpaqueHash(`${digest}"`), true)
  assert.equal(wrapText(`(sha256:${digest})`, 40).at(-1), `${digest.slice(0, 12)}…`)
  assert.equal(isOpaqueHash('6c415b0'), false, 'a short commit is a word')
  assert.equal(isOpaqueHash('prombench'), false)
  const pinned = `docker://prominfra/prombench:master@sha256:${digest}`
  // Never broken inside: the digest is a segment of its own.
  assert.ok(textSegments(pinned).includes(digest), textSegments(pinned).join('|'))
  // On lines wide enough for it, it takes a line of its own, whole.
  assert.deepEqual(wrapText(pinned, 64).at(-1), digest)
  // On narrower lines it is cut at its first 12 digits, whatever the width.
  assert.equal(wrapText(pinned, 40).at(-1), `${digest.slice(0, 12)}…`)
  assert.equal(wrapText(pinned, 30).at(-1), `${digest.slice(0, 12)}…`)
  // A hash in mixed case is one hash too, recognised before camelCase breaks would split it at its capitals.
  const mixed = 'aAbB'.repeat(16)
  assert.deepEqual(textSegments(mixed), [mixed])
  assert.deepEqual(wrapText(mixed, 30), [`${mixed.slice(0, 12)}…`])
  // Only a whole run: the same digits after a letter are part of a name, and break as one.
  assert.ok(textSegments(`x${mixed}`).length > 1)
})

test('the token rule: a line breaks between tokens where one fits, inside a token only where it alone is too long', () => {
  // pydantic trial F-9c5358ce04be.
  assert.deepEqual(wrapText('function: WithInfoValidatorFunction', 30), ['function: ', 'WithInfoValidatorFunction'])
  // Too long for a line alone, the token starts its own line and breaks at its hump there.
  assert.deepEqual(wrapText('-> AfterValidatorFunctionSchema', 26), ['-> ', 'AfterValidatorFunction', 'Schema'])
  // A token longer than a whole line still breaks inside, at its separators.
  assert.deepEqual(wrapText('data aws_iam_policy_document.assume', 24), ['data ', 'aws_iam_policy_document.', 'assume'])
})
