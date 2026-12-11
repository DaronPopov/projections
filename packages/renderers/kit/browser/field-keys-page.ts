// The field keys page's script (field-keys.spec.ts bundles it): entity cards in a `CardGrid` in a `Group`, each listing its raw
// data as `Fields`, as the starter renderer `projections init --renderer custom` scaffolds draws them: data keys as
// long as an API's (`client_secret_expires_at`) or a policy action (`InstanceModerationNote#destroy?`) beside values,
// and in the diff a changed value (`ValueChange`); and a model's card whose short names hold chips (`ChangePills`, a
// `ValueList` of chips).
// The renderer checks' measures run on the page.
import {createElement as h} from 'react'
import {flushSync} from 'react-dom'
import {createRoot} from 'react-dom/client'
import {clippedContent} from '../../testing/src/measure/overflow.js'
import {wordBreaks} from '../../testing/src/measure/text-breaks.js'
import {CardGrid, ContentView, EntityCard, Group} from '../src/react/layout-components.js'
import {Field, Fields} from '../src/react/fields.js'
import {ChangePills, ValueChange} from '../src/react/diff-components.js'
import {ValueList} from '../src/react/facts.js'
import '../react.css'

declare global {
  var showFieldKeys: (diff: boolean, width: number) => void
  var fieldKeysClipping: () => string[]
  var fieldKeysBreaks: () => ReturnType<typeof wordBreaks>
  var fieldKeysCut: () => string[]
  var fieldKeysStacked: () => Record<string, boolean>
  var showFieldKeysScaled: (scale: number, width: number) => void
  var showFieldKeysChips: (width: number) => void
  var fieldKeysFirstField: (id: string) => Record<'name' | 'value', {left: number; top: number; bottom: number}>
}

const entities = [
  {
    id: 'entity:CredentialApplication',
    label: 'CredentialApplication',
    data: {client_id: 'abc123', client_secret: 'secret', client_secret_expires_at: 'always', redirect_uri: 'urn:ietf:wg:oauth:2.0:oob'},
    changed: {key: 'client_secret_expires_at', before: 'never', after: 'always'},
  },
  {
    id: 'entity:REST::V1::NotificationPolicy',
    label: 'REST::V1::NotificationPolicy',
    data: {for_not_following: 'accept', filter_private_mentions: 'always', summary: '3 notifications'},
    changed: {key: 'filter_private_mentions', before: 'filter', after: 'always'},
  },
  {
    // Policy actions beside words, as mastodon's moderation permissions draw them: keys that set whole are wider than
    // half a narrow card, and values of several words.
    id: 'permission:manage_federation',
    label: 'manage_federation',
    data: {'InstanceModerationNote#destroy?': 'outranks target', 'Admin::Base#access?': 'or 19 others', 'DomainBlock#update?': 'always'},
    changed: {key: 'Admin::Base#access?', before: 'or 18 others', after: 'or 19 others'},
  },
  {
    id: 'entity:Status',
    label: 'Status',
    data: {id: '1', visibility: 'public', sensitive: 'false'},
  },
]

const container = document.getElementById('root')
if (!container) throw new Error('The page has no #root')
const root = createRoot(container)
const select = () => undefined

globalThis.showFieldKeys = (diff, width) => {
  const cards = entities.map(entity =>
    h(EntityCard, {
      key: entity.id,
      id: entity.id,
      label: entity.label,
      titleFont: 'code',
      kind: 'Entity',
      selected: false,
      onSelect: select,
      ...(diff && entity.changed ? {change: {status: 'modified' as const}, emphasis: 1, mark: {status: 'modified' as const}} : {}),
      children: h(
        Fields,
        null,
        Object.entries(entity.data).map(([key, value]) =>
          h(Field, {
            key,
            name: key,
            children:
              diff && entity.changed?.key === key
                ? h(ValueChange, {variant: 'text', before: entity.changed.before, after: entity.changed.after})
                : value,
          }),
        ),
      ),
    }),
  )
  flushSync(() => {
    root.render(
      h(
        'div',
        {className: 'pk', 'data-mode': 'comparison', ...(diff ? {'data-diff': ''} : {}), style: {width}},
        h(ContentView, {children: h(Group, {title: 'Entities', children: h(CardGrid, {label: 'Entities', children: cards})})}),
      ),
    )
  })
}

globalThis.fieldKeysClipping = () => clippedContent()
globalThis.fieldKeysBreaks = () => wordBreaks()

// Each field name cut short with an ellipsis: a word of it set whole wider than its column.
globalThis.fieldKeysCut = () =>
  [...document.querySelectorAll('.pk-field > dt .pk-unbreakable-text')].flatMap(text =>
    text.scrollWidth > text.clientWidth + 0.5 ? [`${text.closest('dt')?.textContent ?? ''} is cut short`] : [],
  )

// Whether each card's fields stack, by the card's entity ID.
globalThis.fieldKeysStacked = () =>
  Object.fromEntries(
    [...document.querySelectorAll<HTMLElement>('.pk-entity-card')].map(card => [
      card.dataset.entityId ?? '',
      card.querySelector('.pk-fields')?.hasAttribute('data-stacked') ?? false,
    ]),
  )

// Where the text of a card's first field's name and value are: their text, not their boxes, as a stacked value's indent
// is the padding inside its box.
globalThis.fieldKeysFirstField = id => {
  const field = document.querySelector(`[data-entity-id="${id}"] .pk-field`)
  const name = field?.querySelector('dt')
  const value = field?.querySelector('dd')
  if (!name || !value) throw new Error(`${id} has no field`)
  const text = (element: Element) => {
    const range = document.createRange()
    range.selectNodeContents(element)
    const {left, top, bottom} = range.getBoundingClientRect()
    return {left, top, bottom}
  }
  return {name: text(name), value: text(value)}
}

// The diff's cards mounted afresh in a container drawn at `scale`, as a stage fitted or zoomed draws them.
globalThis.showFieldKeysScaled = (scale, width) => {
  flushSync(() => root.render(null))
  container.style.transform = `scale(${scale})`
  container.style.transformOrigin = '0 0'
  globalThis.showFieldKeys(true, width)
}

// A model's card at `width`, as a Rails renderer draws one: short names (`callbacks`, `methods`) whose values are chips
// of snake_case identifiers, added, removed and unchanged.
const members: [string, 'added' | 'removed' | 'unchanged'][] = [
  ['notify_on_held_login', 'added'],
  ['create_own_topic', 'removed'],
  ['refresh_session_token_after_password_reset', 'added'],
  ['validate', 'unchanged'],
]
globalThis.showFieldKeysChips = width => {
  const items = members.map(([name, change]) => ({key: name, label: name, change}))
  flushSync(() => {
    root.render(
      h(
        'div',
        {className: 'pk', 'data-mode': 'comparison', style: {width}},
        h(ContentView, {
          children: h(CardGrid, {
            label: 'Models',
            children: h(EntityCard, {
              id: 'model:Account',
              label: 'Account',
              kind: 'Model',
              selected: false,
              onSelect: select,
              emphasis: 0,
              children: h(Fields, {
                children: [
                  h(Field, {key: 'callbacks', name: 'callbacks', children: h(ChangePills, {label: 'Callbacks', items})}),
                  h(Field, {
                    key: 'methods',
                    name: 'methods',
                    children: h(ValueList, {label: 'Methods', font: 'code', display: 'chips', items}),
                  }),
                ],
              }),
            }),
          }),
        }),
      ),
    )
  })
}
