// The stage grid page's script (stage-grid.spec.ts bundles it): a `CardGrid` straight in a `ContentView`, as a renderer
// stands its cards on the stage, with the cards, column tracks and any other rule asked for.
import {createElement as h} from 'react'
import {flushSync} from 'react-dom'
import {createRoot} from 'react-dom/client'
import {CardGrid, ContentView, EntityCard} from '../src/react/layout-components.js'
import '../react.css'

declare global {
  var showStageGrid: (cards: number, columns?: string, rule?: string) => void
}

const container = document.getElementById('root')
if (!container) throw new Error('The page has no #root')
const root = createRoot(container)
globalThis.showStageGrid = (cards, columns, rule) => {
  const menus = Array.from({length: cards}, (_, index) =>
    h(EntityCard, {
      key: index,
      id: `menu:${index}`,
      label: `Menu ${index + 1}`,
      kind: 'Menu',
      selected: false,
      onSelect: () => undefined,
      emphasis: 0,
    }),
  )
  flushSync(() => {
    root.render(
      h(
        'div',
        {className: 'pk', 'data-mode': 'extraction'},
        h(ContentView, {
          children: h(CardGrid, {label: 'Menus', children: menus}),
        }),
        // A grid whose tracks stop short of the stage, as a renderer might set its own.
        columns === undefined ? null : h('style', null, `.pk .pk-card-grid { grid-template-columns: ${columns}; }`),
        // Any other rule a renderer might add, such as one placing a card out of the grid's flow.
        rule === undefined ? null : h('style', null, rule),
      ),
    )
  })
}
