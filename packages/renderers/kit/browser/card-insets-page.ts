// The card insets page's script (card-insets.spec.ts bundles it): one kit card for each way a card can end, code
// included, in a single extraction (`Comparing` false), so none reserves a status band, given a change or not; or in a
// comparison, each modified and so ended by its status band, with a card that hugs its content as an unchanged one does
// in the diff.
import {createElement as h, type ReactNode} from 'react'
import {flushSync} from 'react-dom'
import {createRoot} from 'react-dom/client'
import {cardInsets, type CardInsets} from '@githubnext/projections-renderer-testing'
import {Chip} from '../src/react/chip.js'
import {Chips} from '../src/react/chips.js'
import {Fact, Facts, ValueList} from '../src/react/facts.js'
import {Field, Fields} from '../src/react/fields.js'
import {CardGrid, ContentView, EntityCard, RelationshipItem, RelationshipList, Stack} from '../src/react/layout-components.js'
import {Comparing} from '../src/react/shell/frame.js'
import {Text} from '../src/react/type.js'
import '../react.css'

declare global {
  var cardInsets: () => CardInsets[]
  var showCardInsets: (comparing: boolean) => void
}

const noop = () => undefined
/** How a card's top is drawn: its kind above its name, or (`code-title`) a long code name alone, wrapping. */
const heads: Record<string, {label: string; kind?: string; titleFont?: 'code'}> = {
  'code-title': {label: 'transform:settings-panel-options-for-every-extension', titleFont: 'code'},
}
const card = (id: string, children: ReactNode, change: {status: 'unchanged' | 'modified'} | undefined) =>
  h(EntityCard, {
    key: id,
    id,
    ...(heads[id] ?? {label: id, kind: 'Clause'}),
    selected: false,
    onSelect: noop,
    ...(change ? {change} : {}),
    children,
  })
const relationship = (id: string, children: ReactNode) => h(RelationshipItem, {key: id, id, selected: false, onSelect: noop, children})

// A renderer's own note under a card's facts, in no kit class, as GitHub Actions counts the needs its Changes scope
// leaves out.
const note = [
  h(Facts, {key: 'facts', children: h(Fact, {label: 'Runs on', children: 'ubuntu-latest'})}),
  h('p', {key: 'note', style: {marginTop: 8, paddingInline: 12, fontSize: 12}}, '+ 13 more needs, jobs not shown'),
]

const bodies: [string, ReactNode?][] = [
  ['no-body'],
  ['facts', h(Facts, {children: h(Fact, {label: 'Not covered', children: 'credentials or secret stores'})})],
  ['fields', h(Fields, {children: h(Field, {name: 'timeout', children: '30m'})})],
  ['value-list', h(ValueList, {label: 'Parameters', layout: 'stack', items: [{key: 'a', label: 'address review feedback'}]})],
  // Code as a card's only body: a list of values on a line, and one per line.
  [
    'code-values',
    h(ValueList, {
      label: 'Imports',
      font: 'code',
      items: [
        {key: 'a', label: 'io.Reader'},
        {key: 'b', label: 'fmt'},
      ],
    }),
  ],
  [
    'code-value-stack',
    h(ValueList, {
      label: 'Exports',
      font: 'code',
      layout: 'stack',
      items: [
        {key: 'a', label: 'NewServer'},
        {key: 'b', label: 'Run'},
      ],
    }),
  ],
  // A card with no body whose name is code, wrapping onto lines of its own.
  ['code-title'],
  ['chips', h(Chips, {label: 'Tools', children: h(Chip, {label: 'git'})})],
  ['relationships', h(RelationshipList, {label: 'Uses', children: relationship('uses:a', 'a plain relationship')})],
  [
    'relationship-lines',
    h(RelationshipList, {
      label: 'Graders',
      children: relationship(
        'grader:a',
        h(Stack, {
          gap: 1,
          children: [
            h(Text, {key: 'name', variant: 'value', children: 'A grader'}),
            h(Text, {key: 'note', variant: 'meta', children: 'required'}),
          ],
        }),
      ),
    }),
  ],
  ['note', note],
]

const container = document.getElementById('root')
if (!container) throw new Error('The page has no #root')
const root = createRoot(container)
globalThis.showCardInsets = comparing => {
  const cards = bodies.map(([id, body]) => card(id, body, {status: comparing ? 'modified' : 'unchanged'}))
  // An unchanged card in the diff is given no change, so it reserves no band and ends at its body.
  if (comparing) cards.push(card('note-hugging', note, undefined))
  flushSync(() =>
    root.render(h(Comparing, {value: comparing}, h('div', {className: 'pk'}, h(ContentView, null, h(CardGrid, null, cards))))),
  )
}
globalThis.showCardInsets(false)
globalThis.cardInsets = cardInsets
