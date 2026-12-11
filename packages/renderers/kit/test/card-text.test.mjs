import {test} from 'node:test'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {
  cardFooterHeight,
  cardHeight,
  cardIconNames,
  cardIconRoom,
  cardLabelLines,
  cardLabelWidth,
  cardLabelWrapRoom,
  cardTextMetrics,
  cardTextWidth,
  cardWidthRange,
  comparisonModel,
  createGraphTransition,
  cutText,
  diffCardText,
  entityKindLine,
  extractionModel,
  isCardIconName,
  graphCardsWidth,
  graphCardWidth,
  kindText,
  labelRoom,
  scheduleSteps,
  titleLines,
  wrappedLabelRoom,
} from '../dist/index.js'
import {compare, entity, extraction, relationship} from './engine.mjs'

const one = (fields = {}) => ({after: {id: 'a', kind: 'service', label: 'api', ...fields}})

test('a card is as wide as its text needs, between the narrowest and widest card', () => {
  // Short text: the narrowest card.
  assert.equal(graphCardWidth(one()), cardWidthRange.min)
  // A label in monospace: 7.5 units a character at the default size, between 16-unit insets, rounded up to 4.
  assert.equal(graphCardWidth(one({label: 'payments-gateway-v2'})), Math.ceil((32 + 19 * 7.5) / 4) * 4)
  // A kind line with its note, and the detail at its right.
  const kindLine = () => ({text: 'Workspace', note: '+2'})
  const detail = () => '10.12.4'
  const width = graphCardWidth(one(), {kindLine, detail})
  assert.equal(width, Math.ceil((32 + 9 * 6.6 + ' · +2'.length * 6.6 + 8 + 7 * 7.5) / 4) * 4)
  // A file's text starts after its icon.
  assert.equal(graphCardWidth({after: {id: 'f', kind: 'file', label: 'src/gateway.ts'}}), Math.ceil((40 + 14 * 7.5 + 16) / 4) * 4)
  // Longer text is cut at the widest card.
  assert.equal(graphCardWidth(one({label: 'x'.repeat(60)})), cardWidthRange.max)
  // A smaller type size needs less room: VS Code's 11 px over the default 12.
  assert.ok(graphCardWidth(one({label: 'payments-gateway-v2'}), {textScale: 11 / 12}) < graphCardWidth(one({label: 'payments-gateway-v2'})))
})

test('in a comparison a card makes room for its status footer, and both revisions', () => {
  const status = () => [{status: 'modified', glyph: '~', icon: 'modified', label: 'Update in place'}]
  const row = {status: 'modified', before: {id: 'a', kind: 'service', label: 'db'}, after: {id: 'a', kind: 'service', label: 'db'}}
  assert.equal(graphCardWidth(row), cardWidthRange.min, 'one revision has no status')
  assert.equal(graphCardWidth(row, {comparing: true, status}), Math.ceil((32 + 12 + 2.5 + 15 * 6.5) / 4) * 4)
  // A renamed card is as wide as its longer name.
  const renamed = {
    status: 'unchanged',
    renamed: true,
    before: {id: 'a', kind: 'service', label: 'a'},
    after: {id: 'a', kind: 'service', label: 'a-much-longer-name'},
  }
  assert.equal(graphCardWidth(renamed), graphCardWidth({after: renamed.after}))
})

test("a graph's cards share the width its widest text needs", () => {
  const rows = ['api', 'payments-gateway-v2', 'db'].map(label => ({after: {id: label, kind: 'service', label}}))
  assert.equal(graphCardsWidth(rows), graphCardWidth(rows[1]))
  assert.equal(graphCardsWidth([]), cardWidthRange.min)
})

test('a label wraps after its dots onto as many lines as it may, on a card no wider than its widest line needs', () => {
  const name = 'Microsoft.Extensions.DependencyInjection.Abstractions'
  const widest = labelRoom(cardWidthRange.max, false)
  assert.equal(widest, 24)
  // Wrapped, whole, after its dots: onto up to `titleLines` (3) by default, the wrap-before-truncating rule.
  assert.equal(titleLines, 3)
  assert.deepEqual(cardLabelLines(name, widest), ['Microsoft.Extensions.', 'DependencyInjection.', 'Abstractions'])
  // Too few lines: the last is cut, keeping its end, where names that share a start differ.
  assert.deepEqual(cardLabelLines(name, widest, 2), ['Microsoft.Extensions.', 'Dependency…Abstractions'])
  // On one line (a file's path), cut the same way.
  assert.deepEqual(cardLabelLines(name, widest, 1), ['Microsoft.…Abstractions'])
  // A sentence-long task name wraps between its words on the widest card, whole.
  const task = 'Refresh upcoming and missing episodes'
  assert.deepEqual(cardLabelLines(task, labelRoom(cardWidthRange.max, true)), ['Refresh upcoming and ', 'missing episodes'])
  // A label that fits stays on one line.
  assert.deepEqual(cardLabelLines('Polly.Core', widest, 3), ['Polly.Core'])
  // The narrowest line that wraps it onto no more lines than the widest card does.
  assert.equal(wrappedLabelRoom(name, widest, 3), 21)
  assert.equal(wrappedLabelRoom('Azure.Messaging.ServiceBus', widest, 3), 16)
  assert.equal(wrappedLabelRoom('Polly.Core', widest, 3), 10)
  assert.equal(wrappedLabelRoom(name, widest, 1), widest)
  // So a card of long dotted names is narrower than the widest card, and one that may not wrap is the widest.
  const row = {after: {id: 'p', kind: 'package', label: name}}
  assert.equal(graphCardWidth(row), Math.ceil((32 + 21 * 7.5) / 4) * 4)
  assert.equal(graphCardWidth(row, {labelLines: 1}), cardWidthRange.max)
  // A file's path stays on one line.
  const file = {after: {id: 'f', kind: 'file', label: `src/${'nested/'.repeat(6)}gateway.ts`}}
  assert.equal(graphCardWidth(file, {labelLines: 3}), graphCardWidth(file))
})

test("the card label width rule: a long label's wrapped block, else its whole length", () => {
  const name = 'Microsoft.Extensions.DependencyInjection.Abstractions'
  const room = labelRoom(cardWidthRange.max, false)
  // Wrapping onto three lines, it needs only its widest line: 21 characters of code.
  assert.equal(cardLabelWidth(name, 'mono', room, 3), 21 * cardTextMetrics.monoAdvance)
  // On one line, or with a word longer than a line, it needs its whole length (and is cut short at the widest card).
  assert.equal(cardLabelWidth(name, 'mono', room, 1), cardTextWidth(name, 'mono'))
  assert.equal(cardLabelWidth('x'.repeat(60), 'mono', room, 3), cardTextWidth('x'.repeat(60), 'mono'))
  // A label that fits needs its own length, in its own style and type size.
  assert.equal(cardLabelWidth('Polly.Core', 'label', room, 3, 11 / 12), cardTextWidth('Polly.Core', 'label', 11 / 12))
})

test('the card label wrap rule: a label that may wrap breaks at its own block, whatever its card holds', () => {
  const label = '@rspack/plugin-react-refresh'
  const room = labelRoom(cardWidthRange.max, false)
  // On cards whose lines hold 18 or 21 characters, it breaks the same way: at its balanced block's 15.
  assert.equal(cardLabelWrapRoom(label, room, 21, 3), 15)
  assert.equal(cardLabelWrapRoom(label, room, 18, 3), 15)
  // A card narrower than the block still keeps its text within it.
  assert.equal(cardLabelWrapRoom(label, room, 12, 3), 12)
  // On one line, the card's own room.
  assert.equal(cardLabelWrapRoom(label, room, 18, 1), 18)
  // A word longer than a line has no narrower block: it takes all a wider card holds, rather than being cut at `room`.
  assert.equal(cardLabelWrapRoom('x'.repeat(25), room, 26, 3), 26)
})

test('text cut short keeps its start, a kind line too', () => {
  assert.equal(cutText('payments', 20), 'payments')
  assert.equal(cutText('@typescript-eslint/eslint-plugin', 12), '@typescript…')
  assert.equal(kindText('Microsoft.Compute/virtualMachines/extensions', 22), 'Microsoft.Compute/vir…')
  assert.equal(kindText('aws_secretsmanager_secret_version', 12), 'aws_secrets…')
  assert.equal(kindText('Service', 12), 'Service')
})

test("a subtitle's lines keep the space each broke at, so read as one wrapped text they break between words", async () => {
  const {subtitleOf} = await import('../dist/react/graph-canvas/subtitle.js')
  const text = 'Splits any tokens a language model reads into one Rust crate each'
  const lines = subtitleOf({id: 'a', kind: 'crate', label: 'a'}, () => text, cardWidthRange.max, 1)
  assert.ok(lines.length > 1)
  assert.equal(lines.join(''), text)
  assert.ok(lines.slice(0, -1).every(line => line.endsWith(' ') && !line.endsWith('  ')))
  assert.doesNotMatch(lines.at(-1), /\s$/u)
})

test('cards keep one width through a transition, and one revision has no status footer', async () => {
  const before = extraction('graph/v0', [entity('api', 'service'), entity('db', 'database')], [relationship('api->db', 'api', 'db')])
  const after = extraction(
    'graph/v0',
    [entity('api', 'service'), entity('db', 'database'), entity('payments-gateway-v2', 'service')],
    [relationship('api->db', 'api', 'db'), relationship('pay->db', 'payments-gateway-v2', 'db')],
  )
  const model = comparisonModel(before, after, await compare(before, after))
  const width = graphCardsWidth(model.entities, {comparing: true})
  const widths = new Map(model.entities.map(row => [row.id, width]))
  const transition = await createGraphTransition(model, scheduleSteps(model), {widths})
  for (let index = 0; index <= 50; index++) {
    for (const node of transition(index / 50).nodes) {
      assert.equal(node.width, width, `${node.id} at ${index / 50}`)
      assert.equal(node.height, cardHeight(node.after?.kind ?? node.before.kind), `${node.id} has its footer`)
    }
  }
  const single = await createGraphTransition(extractionModel(after), [], {widths})
  for (const node of single(1).nodes) assert.equal(node.height, cardHeight(node.after.kind) - cardFooterHeight, `${node.id}: no footer`)
})

test('badges wrap into rows within the card, a lone overlong one ends in an ellipsis, and the card grows a row per row', async () => {
  const {placeBadges, badgeMetrics} = await import('../dist/index.js')
  const placed = placeBadges(['network', 'jsonValue', 'filesystem', 'x'], 160)
  assert.deepEqual(
    placed.map(badge => badge.row),
    [0, 0, 1, 1],
  )
  for (const badge of placed) assert.ok(badge.x + badge.width <= 160 + 1e-9, `${badge.text} fits its row`)
  const [long] = placeBadges(['a'.repeat(80)], 160)
  assert.ok(long.text.endsWith('…') && long.width <= 160)
  // A highlight's pill makes room for its icon; quiet tags have no pill and start a row of their own after the pills.
  const toned = placeBadges([{text: 'proved', tone: 'highlight'}, 'x', {text: 'cli', tone: 'quiet'}, {text: 'wasm', tone: 'quiet'}], 400)
  assert.deepEqual(
    toned.map(badge => [badge.tone, badge.row]),
    [
      ['highlight', 0],
      [undefined, 0],
      ['quiet', 1],
      ['quiet', 1],
    ],
  )
  assert.equal(toned[0].width, Math.round(6 * 7 * 1e6) / 1e6 + 2 * badgeMetrics.inset + badgeMetrics.icon + badgeMetrics.iconGap)
  assert.equal(toned[2].width, 3 * 7.5)
  // A card with two rows of badges is laid out two rows taller in every frame of a transition.
  const doc = tags =>
    extraction('graph/v0', [entity('a', 'service', {data: {tags}}), entity('b', 'service')], [relationship('r', 'a', 'b', 'calls')])
  const before = doc(['one']),
    after = doc(['one', 'two'])
  const model = comparisonModel(before, after, await compare(before, after))
  const grow = new Map([['a', 2 * badgeMetrics.row]])
  const transition = await createGraphTransition(model, scheduleSteps(model), {grow})
  for (const t of [0, 0.5, 1]) {
    const nodes = transition(t).nodes
    assert.equal(nodes.find(node => node.id === 'a').height, cardHeight('service') + 2 * badgeMetrics.row)
    assert.equal(nodes.find(node => node.id === 'b').height, cardHeight('service'))
  }
})

test('a kind reads in sentence case, except a name written in lowercase', () => {
  assert.deepEqual(entityKindLine('data-source'), {text: 'Data source'})
  assert.deepEqual(entityKindLine('rust-crate'), {text: 'Rust crate'})
  assert.deepEqual(entityKindLine('npm-package'), {text: 'npm package'})
  assert.deepEqual(entityKindLine('pnpm_workspace'), {text: 'pnpm workspace'})
  // Only a whole first word keeps its case: `npmrc` is no name written in lowercase.
  assert.deepEqual(entityKindLine('npmrc-file'), {text: 'Npmrc file'})
})

test("a card's kind line makes room for its icon, and only a known icon takes room", () => {
  assert.ok(isCardIconName('terminal') && cardIconNames.includes('git-compare'))
  for (const name of ['', 'Terminal', 'not-an-icon', '<svg>', 'constructor', 'toString', 42, null]) {
    assert.equal(isCardIconName(name), false, name)
  }
  const kindLine = () => ({text: 'Rust crate component'})
  const plain = graphCardWidth(one(), {kindLine})
  assert.equal(graphCardWidth(one(), {kindLine, icon: () => 'terminal'}), Math.ceil((32 + cardIconRoom + 20 * 6.6) / 4) * 4)
  assert.ok(graphCardWidth(one(), {kindLine, icon: () => 'terminal'}) > plain)
  assert.equal(graphCardWidth(one(), {kindLine, icon: () => 'no-such-icon'}), plain)
  // Either revision's icon keeps the room, so the card never resizes while scrubbing.
  const row = {before: {id: 'a', kind: 'service', label: 'api'}, after: {id: 'a', kind: 'service', label: 'api', data: {icon: 'cpu'}}}
  const icon = revision => revision.data?.icon
  assert.equal(graphCardWidth(row, {kindLine, icon}), graphCardWidth(one(), {kindLine, icon: () => 'cpu'}))
  // In the diff, the kind line starts after the icon.
  const card = diffCardText({after: row.after, kind: {text: 'Service'}, icon: true})
  assert.equal(card.lines[0].x, 16 + cardIconRoom)
  assert.equal(diffCardText({after: row.after, kind: {text: 'Service'}}).lines[0].x, 16)
})

test('the graph renderer docs list exactly the card icons', () => {
  const docs = readFileSync(new URL('../../../../docs/builtins/renderers/graph.md', import.meta.url), 'utf8')
  const listed = /<!-- card-icons -->([\s\S]*?)<!-- end card-icons -->/u.exec(docs)?.[1] ?? ''
  assert.deepEqual(
    [...listed.matchAll(/\x60([a-z0-9-]+)\x60/gu)].map(match => match[1]),
    cardIconNames,
  )
})

test("a card's kind line and note never run into a long detail at its right", async () => {
  const {cardLinesLayout} = await import('../dist/react/graph-canvas/card-lines.js')
  const leftPad = {id: 'package:left-pad', kind: 'external-package', label: 'left-pad'}
  const layout = (note, detail, width = cardWidthRange.max) => {
    const node = {id: leftPad.id, after: leftPad, x: 0, y: 0, width, height: 60, opacity: 1, local: 1, group: false, status: 'unchanged'}
    const drawing = {props: {textScale: 1, detail: () => detail, labelLines: 1}, kindOf: () => ({text: 'Package', identifier: false, note})}
    return cardLinesLayout(node, leftPad, drawing, false)
  }
  for (const [note, detail] of [
    ['+12 dependents', '1.0.0-alpha.20240101+build'],
    ['+3 dependents', '10.0.0-preview.7.25380.108'],
    ['', '0.0.0-insiders.20250101.abcdef'],
    ['+1 dependent', '2.1.0'],
  ]) {
    const text = layout(note, detail)
    const kindLine = cardTextWidth(text.kindShown, 'prose') + (text.note ? cardTextWidth(` · ${text.note}`, 'prose') : 0)
    const detailWidth = cardTextWidth(text.shownDetails[1], 'mono')
    assert.ok(
      text.kindLeft + kindLine + cardTextMetrics.detailGap + detailWidth <= text.textRight + 0.01,
      `${note} beside ${detail}: ${text.kindShown}${text.note ? ` · ${text.note}` : ''} | ${text.shownDetails[1]}`,
    )
    // What is cut short is whole in the card's tooltip.
    if (text.note !== note) assert.ok(text.whole.includes(note), note)
  }
  // A version that leaves room keeps the kind line whole.
  const roomy = layout('+1 dependent', '1.0')
  assert.deepEqual([roomy.kindShown, roomy.note, roomy.shownDetails[1]], ['Package', '+1 dependent', '1.0'])
})

test("a kind line's note marks as context only the renderer's note about the view, never Inferred", () => {
  const kind = {text: 'Package', note: '+3 dependents', context: true}
  const notes = card =>
    card.lines
      .filter(line => line.className === 'node-kind')
      .map(line => line.spans.filter(span => span.tone === 'note').map(span => [span.text, Boolean(span.context)]))
  const inferred = {id: 'p', kind: 'package', label: 'react', confidence: 'inferred'}
  assert.deepEqual(notes(diffCardText({after: inferred, kind, width: 400})), [
    [
      [' · +3 dependents', true],
      [' · Inferred', false],
    ],
  ])
  // A kind cut short puts its note on a line of its own: a line of context alone.
  const long = {...kind, text: 'Package'.repeat(20)}
  const own = diffCardText({after: {...inferred, confidence: undefined}, kind: long}).lines.findLast(line => line.className === 'node-kind')
  assert.deepEqual(own.spans, [{text: '+3 dependents', tone: 'note', context: true}])
  // With Inferred, which fits beside the kind as it would without the count, the count alone goes below.
  assert.deepEqual(notes(diffCardText({after: inferred, kind: long})).slice(-2), [[[' · Inferred', false]], [['+3 dependents', true]]])
  // What isn't context reads as the same card's note without the count, in either layout.
  const kept = card =>
    notes(card).map(line =>
      line
        .filter(([, context]) => !context)
        .map(([text]) => text)
        .join(''),
    )
  // A kind that fills its line puts the note on a line of its own with or without the count.
  const full = {...kind, text: 'P'.repeat(17)}
  assert.deepEqual(kept(diffCardText({after: inferred, kind: full})), kept(diffCardText({after: inferred, kind: {text: full.text}})))
  assert.deepEqual(
    kept(diffCardText({after: inferred, kind, width: 400})),
    kept(diffCardText({after: inferred, kind: {text: kind.text}, width: 400})),
  )
})

test("a kind line's count about the view moves nothing else on the card, at any width", () => {
  // `Inferred` and the detail sit where they would without the count: the count follows them where it fits, else takes
  // a line of its own, so a count that comes and goes between views changes nothing but itself.
  const inferred = {id: 'p', kind: 'package', label: 'react', confidence: 'inferred', data: {version: '18.2.0'}}
  const kept = card =>
    card.lines
      .filter(line => line.className === 'node-kind' || line.className === 'node-detail')
      .map(line => ({
        y: line.y,
        text: line.spans
          .filter(span => !span.context)
          .map(span => span.text)
          .join(''),
      }))
      .filter(line => line.text)
  const detail = item => item.data?.version
  for (const width of [160, 184, 200, 216, 232, 248, 280, 320, 400]) {
    for (const extra of [{}, {detail}]) {
      const counted = diffCardText({after: inferred, kind: {text: 'Package', note: '+3 dependents', context: true}, width, ...extra})
      const plain = diffCardText({after: inferred, kind: {text: 'Package'}, width, ...extra})
      assert.deepEqual(kept(counted), kept(plain), `width ${width}${extra.detail ? ', with a detail' : ''}`)
    }
  }
})

test("in a progress mode, a kind line's count about the view leaves the rest of its note as it is without the count", async () => {
  const {cardLinesLayout} = await import('../dist/react/graph-canvas/card-lines.js')
  const inferred = {id: 'p', kind: 'package', label: 'react', confidence: 'inferred'}
  const layout = (kind, width) => {
    const node = {id: inferred.id, after: inferred, x: 0, y: 0, width, height: 60, opacity: 1, local: 1, group: false, status: 'unchanged'}
    const drawing = {props: {textScale: 1, detail: () => '18.2.0', labelLines: 1}, kindOf: () => kind}
    return cardLinesLayout(node, inferred, drawing, false)
  }
  // What the checks read of the note: what isn't context.
  const kept = text => text.note.slice(text.noteContext && text.noteContext + 3)
  for (let width = cardWidthRange.min; width <= cardWidthRange.max; width += 8) {
    const counted = layout({text: 'Package', note: '+3 dependents', context: true}, width)
    const plain = layout({text: 'Package'}, width)
    assert.equal(kept(counted), plain.note, `width ${width}: ${counted.note}`)
    assert.deepEqual(counted.whole, plain.whole, `width ${width}`)
  }
})
