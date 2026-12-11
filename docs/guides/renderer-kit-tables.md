# Renderer kit: tables

When your entities share comparable properties, reach for `DataTable` instead of
hand-rolling table markup—it handles sorting, diffing, folding, and theme checks
out of the box:

```tsx
import {tableSortControls, type Entity} from '@githubnext/projections-sdk/kit'
import {DataTable, useTableProps} from '@githubnext/projections-sdk/kit/react'
import type {DataTableColumn, RendererProps, ViewOptions} from '@githubnext/projections-sdk/kit/react'

const columns: DataTableColumn<Entity>[] = [
  {id: 'name', label: 'Service', value: entity => entity.label ?? entity.id, font: 'code'},
  {id: 'replicas', label: 'Replicas', value: entity => entity.data?.replicas as number, sort: 'number'},
]
export const options: ViewOptions = {
  controls: tableSortControls({columns, default: {column: 'replicas', direction: 'descending'}}),
}
export function View(props: RendererProps) {
  return <DataTable {...useTableProps(props)} label="Services" columns={columns} rows={props.model.entities} />
}
```

- **Columns** — `value(item)` extracts the sortable value for one version of a
  row and formats it for display (using the host's locale for numbers) unless
  `render(item)` overrides it. Set `font: 'code'` for identifiers while keeping
  column headings in the UI font. `align` defaults to `end` for numeric columns,
  and `width` defaults to `fill` for the first column and `fit` for the rest. A
  `fit` column of words or code narrows to its longest word before the table
  scrolls; figures never wrap. A cell counts as changed when `value` differs
  between revisions or when `changed(before, after)` returns true.
- **Rows** — Pass `model.entities` or any compatible `TableRow` list (`id`,
  `before`, `after`, `status`). Each row is a ring unit with `data-entity-id`,
  and its first cell serves as the select button. `tone(item)` gives a row a
  [tone](renderer-kit-components.md#tones) from the version it shows.
- **Sorting** — Every sortable column header is a button (with `aria-sort` on
  the active column) that toggles sort direction. Configure sorting with
  `sort: 'number' | 'string' | (a, b) => number | false`. Strings use natural
  ordering (`v2` before `v10`), missing values sort last in both directions, and
  label plus ID break ties. `tableSortControls({columns, default})` registers a
  "Sort by" choice and a "Changes first" toggle in the host's settings so the
  host persists the sort and agents can inspect or change it.
  `useTableProps(props)` wires those controls up and forwards header clicks via
  `RendererProps.setControl` so headers, settings, and agents stay in sync.
  Without `onSortChange`, headers remain static.
- **Comparisons** — Rows sort by their After version (or Before for removed
  rows), keeping row order fixed throughout playback. A status column explains
  each change in words. In diff mode, changed cells render a `ValueChange` (was
  → now), added and removed rows render as change regions, and rows containing
  changed cells stay neutral to avoid nested change colors. In progress modes,
  each row shows its version in its own step (`rowProgress`, which
  `useTableProps` sets), rows fade in or out in place, and changed cells tint as
  pills during emphasis, plain text at the endpoints.
- **Lines** — Rows own the table's outer frame and internal rules—one line per
  boundary—and paint identically in any sort order. Where a neutral rule meets a
  change-colored rule, the change hue wins: fully colored rows (added, removed,
  renamed) stack above neutral rows holding changed cells, which stack above
  unchanged rows and the frame. The header row's rule belongs to the frame and
  always wins over the first row beneath it. Inside a `Group`, the table serves
  as the body: the group omits its own border and its header band joins directly
  onto the table's frame.
- **Changes scope** — When `scope` (`RendererProps.scope`, wired through
  `useTableProps`) hides unchanged rows, each contiguous hidden run collapses in
  sorted order into a single `Fold` row ("12 unchanged languages", using `noun`)
  that expands in place and shares the table's border rule. A lone hidden row
  between two shown ones stays a row, since its fold would take as much room;
  the table reports it to the host (`useScopeKept`), which then doesn't count it
  among the hidden, and so does `useFolds`. A renderer folding with `foldList`
  itself reports `keptBeyondScope` of its entries the same way; the
  `scope-hidden` renderer check fails a row drawn but counted hidden. A renderer
  that folds this way (or with `useFolds`) declares
  `capabilities: {changesScope: true}`; one passing `MountOptions.scope`
  declares it already. Without it the host opens comparisons on All, so it never
  says rows are hidden that are drawn.
- **Scrolling** — Tables wider than the frame scroll horizontally in their own
  container with the first column frozen (pass `frozen={false}` to let it scroll
  with the rest).
- **Groups** — When rows belong to groups (the clauses of each grant),
  `group(row)` returns the row's `{key, label}`. Each group gets one heading row
  across the table, above its rows, so no column repeats its name. Groups keep
  the order of their first rows, a sort orders rows within each group, and the
  Changes scope folds each group's unchanged rows on their own. A heading is no
  item: it is never ringed or marked, and what changed in its group is marked on
  its rows. Rows of no group come first, under no heading.
- **Content that wraps** — A column whose cells hold a list of values
  (`ValueList`) or a passage takes `wrap: true`. It takes the width the table
  has to spare, at least `--pk-table-wrap-min` (12rem), and its cells wrap there
  between items and words. The table is as wide as its frame rather than its
  widest line, so the columns after it stay in view. Other `fill` columns fit
  their content beside it. In the diff, a changed value there is drawn whole,
  old and new, where other columns cut a long one with an ellipsis (its whole
  value in the tooltip).
