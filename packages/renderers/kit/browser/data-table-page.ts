// The data table page's script (data-table.spec.ts bundles it): a `DataTable` in a `Group` on the `ContentView` stage, as
// the kit's guide composes them, comparing packages: its first column and versions in the code font, with a renamed row,
// a changed value, an added and an unchanged row, and a long changed summary if asked, in the mode asked for. Under
// the Changes scope (`folded`) the unchanged rows fold, and a second group stacks folds of unchanged cards around a
// card grid.
import {createElement as h} from 'react'
import {flushSync} from 'react-dom'
import {createRoot} from 'react-dom/client'
import type {TableRow} from '../src/table.js'
import {DataTable, type DataTableColumn} from '../src/react/data-table.js'
import {Fold} from '../src/react/fold.js'
import {CardGrid, ContentView, EntityCard, Group, Stack} from '../src/react/layout-components.js'
import {Tag} from '../src/react/type.js'
import {ValueList} from '../src/react/facts.js'
import '../react.css'

interface Package {
  name: string
  version: string
  files: number
  summary?: string
}

export interface TableMode {
  diff: boolean
  progress: number
  emphasis: number
  /** Adds a summary column, and a row whose long summary changed. */
  long?: boolean
  /** Under the Changes scope: the unchanged rows fold, and a group of cards follows, between folds. */
  folded?: boolean
  /**
   * A site's settings, as a renderer of Rails settings lays them out: a fitted name, a type, a `fill` default and a
   * fitted validation whose code is longer than the room the table leaves it, each setting added.
   */
  settings?: boolean
  /** Every column fits its content (`width: 'fit'`), the first included, so none takes the spare width. */
  fit?: boolean
  /**
   * Adds a column of each package's exports as a list of values that wraps within it (`wrap`), after the name, and a
   * column of its plain value (no `render`) that wraps too.
   */
  listed?: boolean
  /** The first column is each package's summary, wrapping within it (`wrap`), and one row's long summary changed. */
  headed?: boolean
  /** Rows in groups by their name's first letter (`group`), each group's heading once above its rows. */
  grouped?: boolean
}

declare global {
  var showTable: (mode: TableMode) => void
}

const columns: DataTableColumn<Package>[] = [
  {id: 'name', label: 'Package', value: item => item.name, font: 'code'},
  {id: 'version', label: 'Version', value: item => item.version, font: 'code'},
  {id: 'files', label: 'Files', value: item => item.files, sort: 'number'},
]
const rows: TableRow<Package>[] = [
  {
    id: 'engine',
    before: {name: 'Engine', version: '1.2.0', files: 12},
    after: {name: 'Engine', version: '1.3.0', files: 14},
    status: 'modified',
  },
  {
    id: 'export',
    before: {name: 'Exporter', version: '2.0.0', files: 3},
    after: {name: 'Emitter', version: '2.0.0', files: 3},
    status: 'modified',
    renamed: true,
  },
  {id: 'events', after: {name: 'Events', version: '0.1.0', files: 5}, status: 'added'},
  {
    id: 'edges',
    before: {name: 'Edges', version: '4.0.1', files: 7},
    after: {name: 'Edges', version: '4.0.1', files: 7},
    status: 'unchanged',
  },
]

const summary = (version: string) =>
  `Parses workflow files, resolves every action and reusable workflow they use, checks their permissions against the repository policy and reports each violation with its line and the rule it breaks, in ${version}`
// The summary's font follows its version: code once it names its fixes, words before.
const longColumns: DataTableColumn<Package>[] = [
  ...columns,
  {id: 'summary', label: 'Summary', value: item => item.summary, font: item => (item.summary?.includes('fixes') ? 'code' : 'text')},
]
const longRows: TableRow<Package>[] = [
  ...rows,
  {
    id: 'linter',
    before: {name: 'Linter', version: '3.0.0', files: 9, summary: summary('the first release')},
    after: {name: 'Linter', version: '3.0.0', files: 9, summary: summary('the second release, with fixes')},
    status: 'modified',
  },
  // An added row whose summary wraps onto a second line, so its height comes from the text, not the cell's minimum.
  {
    id: 'formatter',
    after: {
      name: 'Formatter',
      version: '0.2.0',
      files: 4,
      summary: 'Formats every workflow file it reads in the repository style and reports each line it changed',
    },
    status: 'added',
  },
  // A row whose version changed and whose unchanged summary wraps onto a second line: a row taller than one line, whose
  // height needn't be even, with the version's pills centred down it.
  {
    id: 'parser',
    before: {
      name: 'Parser',
      version: '2.0.0',
      files: 6,
      summary: 'Reads each workflow file into a tree of jobs, steps and the actions every step uses',
    },
    after: {
      name: 'Parser',
      version: '2.1.0',
      files: 6,
      summary: 'Reads each workflow file into a tree of jobs, steps and the actions every step uses',
    },
    status: 'modified',
  },
  // An identifier with no spaces, longer than its column, unchanged.
  {
    id: 'factory',
    before: {
      name: 'Factory',
      version: '1.0.0',
      files: 2,
      summary: 'orderFulfillmentCoordinatorServiceRegistrationHandlerFactoryProviderConfiguration',
    },
    after: {
      name: 'Factory',
      version: '1.0.0',
      files: 2,
      summary: 'orderFulfillmentCoordinatorServiceRegistrationHandlerFactoryProviderConfiguration',
    },
    status: 'unchanged',
  },
]

/** Each package's exports: more than fit on one line beside the table's other columns. */
const exportsOf = (item: Package) => Array.from({length: item.files + 6}, (_, index) => `${item.name.toLowerCase()}_export_${index}`)
// The exports as a list of values that wraps in its column, the column after the name, so others follow it.
const [nameColumn, ...otherColumns] = columns
const listedColumns: DataTableColumn<Package>[] = [
  ...(nameColumn ? [nameColumn] : []),
  {
    id: 'exports',
    label: 'Exports',
    wrap: true,
    value: item => exportsOf(item).join(', '),
    render: item =>
      h(ValueList, {label: `Exports of ${item.name}`, font: 'code', items: exportsOf(item).map(name => ({key: name, label: name}))}),
  },
  ...otherColumns,
  {id: 'about', label: 'About', wrap: true, value: item => `${item.name} ${item.version} reads and checks every file it is given`},
]

const container = document.getElementById('root')
if (!container) throw new Error('The page has no #root')
const root = createRoot(container)
// A run of two unchanged rows, which the Changes scope folds.
const foldedRows: TableRow<Package>[] = [
  ...rows,
  {
    id: 'emoji',
    before: {name: 'Emoji', version: '1.0.0', files: 2},
    after: {name: 'Emoji', version: '1.0.0', files: 2},
    status: 'unchanged',
  },
]
const shown = new Set(['engine', 'export', 'events'])
const scope = {changes: shown, context: new Set<string>(), shown}
// A group of cards between folds of unchanged ones, the folds across the group and the cards set in from its edge.
const models = (emphasis: number) =>
  h(Group, {
    key: 'models',
    title: 'Models',
    children: h(Stack, {
      children: [
        h(Fold, {key: 'before', count: 11, noun: 'models', onToggle: () => undefined}),
        h(CardGrid, {
          key: 'cards',
          label: 'Models',
          children: h(EntityCard, {
            id: 'user',
            label: 'User',
            kind: 'Model',
            selected: false,
            onSelect: () => undefined,
            change: {status: 'added' as const},
            emphasis,
            mark: {status: 'added' as const},
          }),
        }),
        h(Fold, {key: 'after', count: 4, noun: 'models', onToggle: () => undefined}),
      ],
    }),
  })
interface Setting {
  name: string
  type: string
  fallback: string
  validates?: string
}
// The settings, as the forem trial's site-settings renderer draws them (projections.trials#375).
const settingColumns: DataTableColumn<Setting>[] = [
  {id: 'setting', label: 'Setting', value: item => item.name, font: 'code', width: 'fit'},
  {id: 'type', label: 'Type', value: item => item.type, font: 'code'},
  {id: 'default', label: 'Default', value: item => item.fallback, font: 'code', width: 'fill'},
  {id: 'validates', label: 'Validation', value: item => item.validates ?? '—', font: item => (item.validates ? 'code' : 'text')},
]
const settingRows: TableRow<Setting>[] = [
  ['agent_pages_ad_mode', 'string', 'AgentPages::Config::DEFAULT_AD_MODE', '{ inclusion: { in: AgentPages::Config::AD_MODES } }'],
  [
    'agent_pages_billboard_insert_after_paragraph',
    'integer',
    'AgentPages::Config::DEFAULT_INSERT_AFTER_PARAGRAPH',
    '{ numericality: { only_integer: true, greater_than_or_equal_to: 0, less_than_or_equal_to: 50 } }',
  ],
  ['agent_pages_external_confirm_url', 'string', '""', '{ format: { with: %r{\\Ahttps://[^\\s]+\\z}i }, allow_blank: true }'],
  ['agent_pages_enabled', 'boolean', 'false', undefined],
].map(([name, type, fallback, validates]) => ({
  id: name ?? '',
  after: {name: name ?? '', type: type ?? '', fallback: fallback ?? '', ...(validates ? {validates} : {})},
  status: 'added' as const,
}))

/** The columns a mode shows: with the exports list, with the summary, or the plain ones. */
function columnsOf({long = false, listed = false, headed = false}: TableMode): DataTableColumn<Package>[] {
  if (listed) return listedColumns
  if (headed) return [{id: 'summary', label: 'Summary', value: item => item.summary, wrap: true}, ...columns]
  return long ? longColumns : columns
}

/** A row's group: the letter its name starts with in the version the table sorts by, as a heading. */
const byLetter = (row: TableRow<Package>) => {
  const name = (row.after ?? row.before)?.name ?? ''
  return name ? {key: name.charAt(0), label: `Starting with ${name.charAt(0)}`} : undefined
}
// Two groups, each with a run of two unchanged rows, which the Changes scope folds on their own.
const groupedRows: TableRow<Package>[] = [
  ...foldedRows,
  ...['Logger', 'Lexer', 'Linker'].map(name => ({
    id: name.toLowerCase(),
    before: {name, version: '1.0.0', files: 1},
    after: {name, version: name === 'Linker' ? '1.1.0' : '1.0.0', files: 1},
    status: name === 'Linker' ? ('modified' as const) : ('unchanged' as const),
  })),
]
const groupedShown = new Set([...shown, 'linker'])
const groupedScope = {changes: groupedShown, context: new Set<string>(), shown: groupedShown}

/** The rows a mode shows: in groups, with long summaries, with a run the Changes scope folds, or the plain ones. */
function rowsOf({long = false, folded = false, grouped = false, headed = false}: TableMode): TableRow<Package>[] {
  if (grouped) return groupedRows
  if (long || headed) return longRows
  return folded ? foldedRows : rows
}

globalThis.showTable = mode => {
  const {diff, progress, emphasis, folded = false, fit = false, settings = false, grouped = false} = mode
  if (settings) {
    flushSync(() => {
      root.render(
        h(
          'div',
          {className: 'pk'},
          h(ContentView, {
            children: h(Group, {
              title: 'Settings::General',
              children: h(DataTable<Setting>, {
                label: 'Settings',
                columns: settingColumns,
                rows: settingRows,
                comparing: true,
                diff,
                progress,
                emphasis: () => emphasis,
                frozen: true,
                selectedId: null,
                onSelect: () => undefined,
              }),
            }),
          }),
        ),
      )
    })
    return
  }
  const table = h(DataTable<Package>, {
    label: 'Packages',
    columns: columnsOf(mode).map(column => (fit ? {...column, width: 'fit' as const} : column)),
    rows: rowsOf(mode),
    comparing: true,
    diff,
    progress,
    emphasis: () => emphasis,
    frozen: true,
    selectedId: null,
    onSelect: () => undefined,
    ...(folded ? {scope: grouped ? groupedScope : scope} : {}),
    ...(grouped ? {group: byLetter, noun: 'packages'} : {}),
  })
  flushSync(() => {
    root.render(
      h(
        'div',
        {className: 'pk', ...(folded ? {'data-mode': 'comparison', 'data-scope': 'changes'} : {})},
        h(ContentView, {
          children: [
            h(Group, {key: 'group', title: 'Packages', children: table}),
            ...(folded ? [models(emphasis)] : []),
            // Tags beside it, in words and as code.
            h('p', {key: 'tags'}, h(Tag, {code: true, children: 'net/http'}), ' ', h(Tag, {children: 'Singleton'})),
          ],
        }),
      ),
    )
  })
}
