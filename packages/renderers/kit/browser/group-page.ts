// The group page's script (groups.spec.ts bundles it): groups composed from the kit alone, with no CSS of their own, as
// renderers compose them. Cards in a group's body, stacked (`Group` > `Stack` > `EntityCard`) or straight in it, in a
// group that presents an item or not; groups stacked in a selectable group's body, one holding a table and one a card grid; and groups in a
// padded group's body. The SDK rings their items, and the renderer checks' measures run on the page.
import {createElement as h, type ReactElement, type ReactNode} from 'react'
import {flushSync} from 'react-dom'
import {createRoot} from 'react-dom/client'
import {connectRings} from '@githubnext/projections-renderer-sdk/rings'
import {ringFailures, ringNeutral} from '../../testing/src/measure/rings.js'
import {coveredFrames} from '../../testing/src/measure/frames.js'
import {stageInsets} from '../../testing/src/measure/stage-insets.js'
import type {TableRow} from '../src/table.js'
import {DataTable, type DataTableColumn} from '../src/react/data-table.js'
import {CardGrid, ContentView, EntityCard, Group, Stack} from '../src/react/layout-components.js'
import {Fold} from '../src/react/fold.js'
import {ValueList} from '../src/react/facts.js'
import {Code} from '../src/react/type.js'
import '../react.css'

export type Composition =
  | 'cards'
  | 'direct-cards'
  | 'selectable-cards'
  | 'folded-cards'
  | 'nested'
  | 'direct-nested'
  | 'padded-nested'
  | 'table-then-groups'
  | 'table-then-direct-groups'
  | 'captioned-table-then-groups'
  | 'bare-list'
  | 'bare-words'

declare global {
  var showGroups: (composition: Composition, width: number) => void
  var groupRing: (id: string, state: 'hover' | 'selected') => Promise<string[]>
  var groupFrames: () => ReturnType<typeof coveredFrames>
  var groupInsets: () => ReturnType<typeof stageInsets>
  var groupUnits: () => string[]
  var groupUnreachable: () => {controls: number; missed: string[]}
}

const container = document.getElementById('root')
if (!container) throw new Error('The page has no #root')
const root = createRoot(container)
const rings = connectRings(globalThis.window)
const select = () => undefined

/** A service's card: unchanged, or changed with its status in its footer band (a frame). */
const card = (id: string, label: string, status?: 'added' | 'removed' | 'modified') =>
  h(EntityCard, {
    key: id,
    id,
    label,
    titleFont: 'code',
    kind: 'Service',
    subtitle: 'GET /orders/{id}',
    subtitleFont: 'code',
    selected: false,
    onSelect: select,
    ...(status ? {change: {status}, emphasis: 1, mark: {status}} : {}),
  })

const cards = () => [
  card('service:catalog', 'Catalog.API', 'modified'),
  card('service:basket', 'Basket.API'),
  card('service:checkout', 'Checkout.API', 'added'),
]

interface Binding {
  method: string
  path: string
}
const columns: DataTableColumn<Binding>[] = [
  {id: 'method', label: 'Method', value: item => item.method, font: 'code'},
  {id: 'path', label: 'Path', value: item => item.path, font: 'code'},
]
const bindings: TableRow<Binding>[] = [
  {id: 'binding:get', after: {method: 'GET', path: '/v1/orders/{id}'}, status: 'added'},
  {
    id: 'binding:list',
    before: {method: 'GET', path: '/v1/orders'},
    after: {method: 'GET', path: '/v1/orders'},
    status: 'unchanged',
  },
]

/** A method's group: selectable, holding a table of its HTTP bindings or a card grid of what it calls. */
const method = (id: string, title: string, children: ReactNode) =>
  h(Group, {key: id, id, title, titleFont: 'code', level: 3, onSelect: select, change: {status: 'modified'}, emphasis: 1, children})

const methods = () => [
  method(
    'rpc:GetOrder',
    'GetOrder',
    h(DataTable<Binding>, {
      label: 'HTTP bindings of GetOrder',
      columns,
      rows: bindings,
      comparing: true,
      diff: false,
      progress: 1,
      emphasis: () => 1,
      selectedId: null,
      onSelect: select,
    }),
  ),
  method('rpc:ListOrders', 'ListOrders', h(CardGrid, {label: 'Calls', children: [card('service:ledger', 'Ledger.API', 'removed')]})),
]

/** A table of bindings, unselectable, as the body of a group that more follows. */
const bindingTable = () =>
  h(DataTable<Binding>, {key: 'bindings', label: 'HTTP bindings', columns, rows: bindings, comparing: true, progress: 1, emphasis: () => 1})

/** A padded group stacked or straight in another's body, after its table. */
const trailing = (id: string) => h(Group, {key: id, title: id, level: 3, padded: true, children: 'GET /v1/orders'})

const composed: Record<Composition, () => ReactElement> = {
  cards: () => h(Group, {title: 'Services', children: h(Stack, {children: cards()})}),
  // Cards straight in the group's body, no `Stack` between them.
  'direct-cards': () => h(Group, {id: 'layer:api', title: 'API', onSelect: select, children: cards()}),
  'selectable-cards': () => h(Group, {id: 'layer:api', title: 'API', onSelect: select, children: h(Stack, {children: cards()})}),
  // Folds of unchanged cards run across the group, the cards between them inside its edge.
  'folded-cards': () =>
    h(Group, {
      title: 'Services',
      children: h(Stack, {
        children: [
          h(Fold, {key: 'before', count: 11, noun: 'services', onToggle: select}),
          ...cards(),
          h(Fold, {key: 'after', count: 4, noun: 'services', onToggle: select}),
        ],
      }),
    }),
  nested: () =>
    h(Group, {
      id: 'service:Orders',
      title: 'Orders',
      titleFont: 'code',
      onSelect: select,
      change: {status: 'modified'},
      emphasis: 1,
      children: h(Stack, {gap: 2, children: methods()}),
    }),
  // Groups straight in the group's body, no `Stack` between them.
  'direct-nested': () => h(Group, {id: 'service:Orders', title: 'Orders', titleFont: 'code', onSelect: select, children: methods()}),
  'padded-nested': () => h(Group, {title: 'Orders', titleFont: 'code', padded: true, children: h(Stack, {gap: 2, children: methods()})}),
  // A table as a selectable group's body, its edge the group's, then groups stacked after it, or straight in the body.
  'table-then-groups': () =>
    h(Group, {
      id: 'service:Orders',
      title: 'Orders',
      onSelect: select,
      children: [bindingTable(), h(Stack, {key: 'more', gap: 3, children: [trailing('Ledger'), trailing('Refunds')]})],
    }),
  'table-then-direct-groups': () =>
    h(Group, {
      id: 'service:Orders',
      title: 'Orders',
      onSelect: select,
      children: [bindingTable(), trailing('Ledger'), trailing('Refunds')],
    }),
  // The same, captioned in words beside code: the caption is set in, the table still runs edge to edge.
  'captioned-table-then-groups': () =>
    h(Group, {
      id: 'service:Orders',
      title: 'Orders',
      onSelect: select,
      children: [
        'Bound by ',
        h(Code, {key: 'module', children: 'OrdersModule'}),
        '.',
        bindingTable(),
        h(Stack, {key: 'more', gap: 3, children: [trailing('Ledger'), trailing('Refunds')]}),
      ],
    }),
  // Bare content straight in a group: an inline list of code that wraps at a phone's width, set in from the group's
  // edge on every line, and words beside code, which the group gives a padded body.
  'bare-list': () =>
    h(Group, {
      id: 'service:Orders',
      title: 'Orders',
      onSelect: select,
      children: h(ValueList, {
        label: 'Fields',
        code: true,
        items: ['createdAt', 'id', 'key', 'lastAccessedAt', 'ref', 'sizeInBytes', 'version', 'workflowName', 'headBranch'].map(name => ({
          key: name,
          label: name,
        })),
      }),
    }),
  'bare-words': () =>
    h(Group, {
      id: 'service:Orders',
      title: 'Orders',
      onSelect: select,
      children: ['Serves ', h(Code, {key: 'rpc', children: 'orders.v1.OrderService'}), ' over gRPC and HTTP, behind the gateway'],
    }),
}

globalThis.showGroups = (composition, width) => {
  rings.set({selected: null, hovered: null})
  flushSync(() => {
    root.render(h('div', {className: 'pk', 'data-mode': 'comparison', style: {width}}, h(ContentView, {children: composed[composition]()})))
  })
}

globalThis.groupUnits = () => [
  ...new Set([...document.querySelectorAll('[data-entity-id]')].map(unit => unit.getAttribute('data-entity-id') ?? '')),
]

globalThis.groupRing = async (id, state) => {
  rings.set({selected: null, hovered: null})
  await ringNeutral(id)
  rings.set(state === 'hover' ? {hovered: id} : {selected: id})
  await new Promise<void>(resolve => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        resolve()
      })
    })
  })
  return ringFailures({id, state})
}

globalThis.groupFrames = () => coveredFrames()

globalThis.groupInsets = () => stageInsets()

// Each item's control (a card's button, a selectable title, a table row's cell) that a click at its centre doesn't reach:
// something drawn over it takes the click. Each is scrolled into view first: a point outside the viewport hits nothing.
globalThis.groupUnreachable = () => {
  const controls = [...document.querySelectorAll('[data-entity-id] :is(button, .pk-table-cell)')]
  const missed = controls.flatMap(control => {
    control.scrollIntoView({block: 'center', inline: 'center'})
    const box = control.getBoundingClientRect()
    if (box.width <= 0 || box.height <= 0) return []
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
    return hit && (control === hit || control.contains(hit))
      ? []
      : [`${control.closest('[data-entity-id]')?.getAttribute('data-entity-id')}: ${hit?.className ?? 'nothing'}`]
  })
  return {controls: controls.length, missed}
}
