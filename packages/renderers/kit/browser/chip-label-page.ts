// The chip label page's script (chip-labels.spec.ts bundles it): chips whose labels are plain-string identifiers,
// as `ChangePills` and a code `ValueList` with `display="chips"` draw them, in a card's `Field`, at the width asked for;
// and, if asked, a chip holding a stacked value change.
import {createElement as h} from 'react'
import {flushSync} from 'react-dom'
import {createRoot} from 'react-dom/client'
import {ChangePills, ValueChange} from '../src/react/diff-components.js'
import {Chip} from '../src/react/chip.js'
import {Chips} from '../src/react/chips.js'
import {ValueList} from '../src/react/facts.js'
import {Field, Fields} from '../src/react/fields.js'
import {CardGrid, ContentView, EntityCard} from '../src/react/layout-components.js'
import {wordBreaks} from '../../testing/src/measure/text-breaks.js'
import '../react.css'

declare global {
  var showChipLabels: (width: number, structured?: boolean) => void
  var textBreaks: () => ReturnType<typeof wordBreaks>
}

// Callback and method names: snake_case identifiers, one with a word too long for a narrow chip.
const names: [string, 'added' | 'removed' | 'unchanged'][] = [
  ['notify_on_held_login', 'added'],
  ['create_own_topic', 'removed'],
  ['refresh_session_token_after_password_reset', 'added'],
  ['validate', 'unchanged'],
  // A word under the length set whole with an ellipsis, wider than a narrow chip.
  ['abcdefghijklm', 'added'],
]

const container = document.getElementById('root')
if (!container) throw new Error('The page has no #root')
const root = createRoot(container)
globalThis.showChipLabels = (width, structured = false) => {
  const items = names.map(([name, change]) => ({key: name, label: name, change}))
  flushSync(() => {
    root.render(
      h(
        'div',
        {className: 'pk', 'data-mode': 'comparison', style: {width: `${width}px`}},
        h(ContentView, {
          children: h(CardGrid, {
            label: 'Models',
            children: h(EntityCard, {
              id: 'account',
              label: 'Account',
              kind: 'Model',
              selected: false,
              onSelect: () => undefined,
              emphasis: 0,
              children: h(Fields, {
                children: [
                  h(Field, {key: 'pills', name: 'callbacks', children: h(ChangePills, {label: 'Callbacks', items})}),
                  h(Field, {
                    key: 'list',
                    name: 'methods',
                    children: h(ValueList, {label: 'Methods', font: 'code', display: 'chips', items}),
                  }),
                  // A structured label: a value change stacked in a prose chip, its two values read one by one.
                  structured &&
                    h(Field, {
                      key: 'versions',
                      name: 'versions',
                      children: h(Chips, {
                        label: 'Versions',
                        children: h(Chip, {
                          label: h(ValueChange, {layout: 'stacked', font: 'code', before: 'foo', after: 'bar'}),
                          font: 'text',
                          change: 'modified',
                        }),
                      }),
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

globalThis.textBreaks = () => wordBreaks()
