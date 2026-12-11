// The matrix page's script (matrix-grid.spec.ts bundles it): a `MatrixGrid` of runs by OS and Node version in a
// `Group` on the `ContentView` stage, its cells holding what their headings don't say (a runner label in code, a
// version in words, a count), one cell's content in a label of the renderer's own, and cells that arrive, leave or are
// marked only, at the emphasis asked for; and, if asked, each cell a run the host selects.
import {createElement as h} from 'react'
import {flushSync} from 'react-dom'
import {createRoot} from 'react-dom/client'
import {MatrixGrid, type MatrixCell} from '../src/react/matrix-grid.js'
import {ContentView, Group} from '../src/react/layout-components.js'
import {Code} from '../src/react/type.js'
import '../react.css'

declare global {
  var showMatrix: (emphasis: number, selectable?: boolean) => void
}

const cells: Record<string, MatrixCell | null> = {
  'ubuntu:18': {content: h(Code, {children: 'ubuntu-22.04'}), title: 'ubuntu, Node 18'},
  'ubuntu:20': {content: h(Code, {children: 'ubuntu-24.04'}), change: 'added', title: 'ubuntu, Node 20'},
  'macos:18': {content: 'arm64', title: 'macos, Node 18'},
  'macos:20': {content: h('span', {className: 'pk-label'}, 'x64'), change: 'removed', title: 'macos, Node 20'},
  'windows:18': {content: 12, change: 'modified', title: 'windows, Node 18'},
  'windows:20': {change: 'added'},
}

const container = document.getElementById('root')
if (!container) throw new Error('The page has no #root')
const root = createRoot(container)
globalThis.showMatrix = (emphasis, selectable = false) => {
  flushSync(() => {
    root.render(
      h(
        'div',
        {className: 'pk', 'data-mode': 'comparison'},
        h(ContentView, {
          children: h(Group, {
            title: 'Test matrix',
            children: h(MatrixGrid, {
              label: 'Runs',
              rows: {name: 'os', values: [{key: 'ubuntu'}, {key: 'macos'}, {key: 'windows'}]},
              columns: {name: 'node', values: [{key: '18'}, {key: '20', change: 'added'}]},
              cell: (row, column) => {
                const found = cells[`${row}:${column}`]
                // Selectable, each cell draws a run of its own.
                return found && selectable ? {...found, id: `run:${row}:${column}`} : (found ?? null)
              },
              ...(selectable ? {onSelect: () => undefined, selectedId: 'run:macos:18'} : {}),
              emphasis,
            }),
          }),
        }),
      ),
    )
  })
}
