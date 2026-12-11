// The status spacing page's script (status-spacing.spec.ts bundles it): a change's status as a renderer sets it beside
// a label, its icon alone (`ChangeGlyph`, at the label's size) and its icon and words (`ChangeStatus`, which sets itself
// at xs), at the font size asked for; with `inherit`, `ChangeStatus` takes that size too, so its icon-and-words part is
// measured at every size.
import {createElement as h} from 'react'
import {flushSync} from 'react-dom'
import {createRoot} from 'react-dom/client'
import {ChangeGlyph, ChangeStatus} from '../src/react/components.js'
import {ContentView} from '../src/react/layout-components.js'
import '../react.css'

declare global {
  var showStatuses: (fontSize: string, inherit?: boolean) => void
}

const changes = ['added', 'removed', 'modified'] as const

const container = document.getElementById('root')
if (!container) throw new Error('The page has no #root')
const root = createRoot(container)
globalThis.showStatuses = (fontSize, inherit = false) => {
  flushSync(() => {
    root.render(
      h(
        'div',
        {className: 'pk', 'data-mode': 'comparison', style: {width: '480px'}},
        inherit ? h('style', null, '.pk .pk-change-status { font-size: inherit; }') : null,
        h(ContentView, {
          children: changes.map(change =>
            h(
              'div',
              {key: change, style: {fontSize: `var(--projections-${fontSize === 'md' ? 'font-size' : `font-size-${fontSize}`})`}},
              h(ChangeGlyph, {change: {status: change}, emphasis: 1}),
              ' Arrange submenu ',
              h(ChangeStatus, {change: {status: change}, emphasis: 1}),
            ),
          ),
        }),
      ),
    )
  })
}
