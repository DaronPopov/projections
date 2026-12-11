// The card insets page's script (card-insets.spec.ts bundles it): one kit card for each way a card can end, code
// included, in a single extraction (`Comparing` false), so none reserves a status band, given a change or not; or in a
// comparison, each modified and so ended by its status band, with a card that hugs its content as an unchanged one does
// in the diff.
import {createElement as h, type ReactNode} from 'react'
import {flushSync} from 'react-dom'
import {createRoot} from 'react-dom/client'
import {cardInsets, type CardInsets} from '@githubnext/projections-renderer-testing'
import {offCentreLabels} from '../../testing/src/measure/labels.js'
import {Chip} from '../src/react/chip.js'
import {Chips} from '../src/react/chips.js'
import {Fact, Facts, ValueList} from '../src/react/facts.js'
import {Field, Fields} from '../src/react/fields.js'
import {
  CardGrid,
  ContentView,
  EntityCard,
  type EntityCardProps,
  RelationshipItem,
  RelationshipList,
  Stack,
} from '../src/react/layout-components.js'
import {ChangeStatus} from '../src/react/components.js'
import {Comparing} from '../src/react/shell/frame.js'
import {Text} from '../src/react/type.js'
import '../react.css'

declare global {
  var cardInsets: () => CardInsets[]
  var showCardInsets: (comparing: boolean) => void
  var showNameCards: () => void
  var showBlankFoot: () => void
  var offCentre: () => ReturnType<typeof offCentreLabels>
}

const noop = () => undefined
const card = (id: string, children: ReactNode, change: {status: 'unchanged' | 'modified'} | undefined, own: Own = {}) =>
  h(EntityCard, {key: id, id, label: id, kind: 'Clause', selected: false, onSelect: noop, ...own, ...(change ? {change} : {}), children})
const relationship = (id: string, children: ReactNode) => h(RelationshipItem, {key: id, id, selected: false, onSelect: noop, children})

// A renderer's own note under a card's facts, in no kit class, as GitHub Actions counts the needs its Changes scope
// leaves out.
const note = [
  h(Facts, {key: 'facts', children: h(Fact, {label: 'Runs on', children: 'ubuntu-latest'})}),
  h('p', {key: 'note', style: {marginTop: 8, paddingInline: 12, fontSize: 12}}, '+ 13 more needs, jobs not shown'),
]

/** A card's own props beyond its body: a code title or subtitle, under no kind word. */
type Own = Partial<Pick<EntityCardProps, 'label' | 'titleFont' | 'kind' | 'subtitle' | 'subtitleFont'>>

/**
 * Relationships whose last row, unchanged, is drawn on lines of its own with its change status after them, as a
 * renderer's comparison draws every row's (`ChangeStatus`): its status draws nothing, but keeps its room on a line of its
 * own at the card's foot.
 */
const statusRow = (comparing: boolean) =>
  h(RelationshipList, {
    label: 'Options',
    children: h(RelationshipItem, {
      id: 'option:a',
      selected: false,
      onSelect: noop,
      children: [
        h(Stack, {
          key: 'lines',
          gap: 1,
          children: [
            h(Text, {key: 'name', variant: 'value', children: 'An option'}),
            h(Text, {key: 'note', variant: 'meta', children: 'unchanged'}),
          ],
        }),
        comparing ? h(ChangeStatus, {key: 'status', change: {status: 'unchanged'}, emphasis: 0}) : null,
      ],
    }),
  })

const bodies: [string, (ReactNode | ((comparing: boolean) => ReactNode))?, Own?][] = [
  ['no-body'],
  ['facts', h(Facts, {children: h(Fact, {label: 'Not covered', children: 'credentials or secret stores'})})],
  ['fields', h(Fields, {children: h(Field, {name: 'timeout', children: '30m'})})],
  ['value-list', h(ValueList, {label: 'Parameters', layout: 'stack', items: [{key: 'a', label: 'address review feedback'}]})],
  // A command's JSON fields under its summary, as code its items select (gh's --json fields, projections.trials#392).
  [
    'code-values',
    h(ValueList, {label: 'JSON fields', code: true, onSelect: noop, items: [{key: 'hosts', label: 'hosts', entityId: 'field:hosts'}]}),
    {
      label: 'status',
      titleFont: 'code',
      kind: undefined,
      subtitle: 'Display active account and authentication state on each known GitHub host',
    },
  ],
  // A code title alone, and one under a code subtitle that wraps (a plugin API's methods, projections.trials#411).
  ['code-title', undefined, {label: 'registerValueTransformer', titleFont: 'code', kind: undefined}],
  [
    'code-subtitle',
    undefined,
    {
      label: 'addToSerializer',
      titleFont: 'code',
      kind: undefined,
      subtitle: '(serializer, attr, block = nil, respect_plugin_enabled: true, include_condition: nil)',
      subtitleFont: 'code',
    },
  ],
  // Code values one per line, ending the card.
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
  // In a comparison, a row's status room on a line of its own ends the card.
  ['status-row', statusRow],
]

const container = document.getElementById('root')
if (!container) throw new Error('The page has no #root')
const root = createRoot(container)
globalThis.showCardInsets = comparing => {
  const cards = bodies.map(([id, body, own]) =>
    card(id, typeof body === 'function' ? body(comparing) : body, {status: comparing ? 'modified' : 'unchanged'}, own),
  )
  // An unchanged card in the diff is given no change, so it reserves no band and ends at its body.
  if (comparing) cards.push(card('note-hugging', note, undefined))
  // An unchanged card in the diff, its status band reserved, ending in its unchanged row's status room.
  if (comparing) cards.push(card('status-row-unchanged', statusRow(true), {status: 'unchanged'}))
  flushSync(() =>
    root.render(h(Comparing, {value: comparing}, h('div', {className: 'pk'}, h(ContentView, null, h(CardGrid, null, cards))))),
  )
}
globalThis.showCardInsets(false)
globalThis.cardInsets = cardInsets

/** Cards holding only their name, one line in a bar no taller than a chip: in code, and in words. */
globalThis.showNameCards = () =>
  flushSync(() =>
    root.render(
      h(
        'div',
        {className: 'pk'},
        h(
          ContentView,
          null,
          h(Stack, null, [
            h(EntityCard, {key: 'code', id: 'name-code', label: 'createServer', titleFont: 'code', selected: false, onSelect: noop}),
            h(EntityCard, {key: 'text', id: 'name-text', label: 'Create server', selected: false, onSelect: noop}),
          ]),
        ),
      ),
    ),
  )
globalThis.offCentre = () => offCentreLabels()

/**
 * A card ending in a renderer's own block held taller than its one line (a 20px line in a block at least 32px tall), so
 * blank room sits under its line at the card's foot: the probe must still see it.
 */
globalThis.showBlankFoot = () =>
  flushSync(() =>
    root.render(
      h(
        'div',
        {className: 'pk'},
        h(
          ContentView,
          null,
          h(
            Stack,
            null,
            card('blank-foot', h('p', {style: {margin: 0, paddingInline: 12, minHeight: 32, lineHeight: '20px'}}, 'A note'), undefined),
          ),
        ),
      ),
    ),
  )
