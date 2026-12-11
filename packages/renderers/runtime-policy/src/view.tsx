import {useCallback, useEffect, useMemo, useState, type ElementType, type ReactNode} from 'react'
import {EmptyDomain, Fold, Group, type RendererProps} from '@githubnext/projections-renderer-kit/react'
import {buildModel} from './build.js'
import type {Item, Side} from './model.js'
import type {accepts} from './accepts.js'
import {markOf, runs, statusStrength, type Frame, type Run} from './frame.js'
import {Head} from './row.js'
import {Agent, Kernel, Policy, Workload} from './tables.js'
import {Lane} from './lanes.js'
import {changedRows, foldUnchanged, unchangedControl, type Entry} from './fold.js'
import {comparisonSide} from '@githubnext/projections-renderer-sdk/crossover'

/** Folding: whether runs of unchanged rows fold (the `unchanged` control, in the All scope of a comparison), which folds are open, and how one opens or closes. */
interface Folding {
  on: boolean
  /** What changes, from the diff whatever the frame shows (`changedRows`). */
  changed: ReadonlySet<string>
  expanded: ReadonlySet<string>
  toggle: (key: string) => void
}

const plural = (count: number, [one, many]: readonly [string, string]) => (count === 1 ? one : many)

/** A fold of unchanged rows or hooks, in its table: as a row of the table's grid, its glyph and label at the names' inset. */
function UnchangedFold({
  entry,
  noun,
  folding,
  as,
}: {
  entry: Entry<Item> & {type: 'fold'}
  noun: readonly [string, string]
  folding: Folding
  as: ElementType
}) {
  return (
    <Fold
      as={as}
      className="rp-fold"
      count={entry.count}
      noun={plural(entry.count, noun)}
      open={entry.open}
      onToggle={() => folding.toggle(entry.key)}
    />
  )
}

/** A section's rows, each run of unchanged rows folded when folding is on, with the change runs of what's listed. */
function Rows<T extends Item>({
  items,
  frame,
  folding,
  noun,
  render,
}: {
  items: readonly T[]
  frame: Frame
  folding: Folding
  noun: (run: readonly T[]) => readonly [string, string]
  render: (item: T, run: Run | undefined) => ReactNode
}) {
  const entries = foldUnchanged(items, item => folding.changed.has(item.row.id), folding.on, folding.expanded, 2)
  const marks = runs(entries.map(entry => (entry.type === 'item' ? markOf(entry.item, frame) : undefined)))
  return entries.map((entry, index) => {
    if (entry.type === 'item') return render(entry.item, marks[index])
    const start = items.findIndex(item => item.row.id === entry.key)
    return (
      <UnchangedFold
        key={`fold:${entry.key}`}
        entry={entry}
        noun={noun(items.slice(start, start + entry.count))}
        folding={folding}
        as="li"
      />
    )
  })
}

const deploymentNoun = (run: readonly Item[]): readonly [string, string] =>
  run.every(item => item.entity.kind === 'kernel')
    ? ['kernel', 'kernels']
    : run.every(item => item.entity.kind === 'agent')
      ? ['agent', 'agents']
      : ['row', 'rows']

/**
 * Runtime security policies: the agent and kernels, the policies and the
 * workloads they cover, then one lane per hook, grouped by what the hook
 * observes, holding every policy's rules there: when each acts, what it does
 * and whom it applies to.
 *
 * Each section is a kit `Group`, a titled panel whose header band names it
 * beside its subject's icon (a server for the agent and kernels, a shield for
 * policies, a box for workloads, then one per category), holding one table: quiet column headers, then divided rows on a shared
 * column grid; a category's table is grouped by hook, each lane headed by its
 * hook over its rules' column headers. In a comparison every changed row
 * states its change in a status column, a stack of icon-led lines (`Removed`,
 * then `No longer covered`), filled and edged in the change's hue while the host highlights it; a row
 * inside an added or removed region inherits the region's mark instead of
 * stacking another. Identifiers, paths, values and selectors are code; the
 * connecting words are prose.
 */
export function RuntimePolicyView(props: RendererProps<typeof accepts>) {
  const {comparing, diff, model, declareControls} = props
  const side: Side = comparisonSide({comparing, diff, progress: props.progress})
  const metadata = props.init.mode === 'comparison' ? props.init.comparison.metadata : undefined
  const view = useMemo(() => buildModel(model, side, metadata), [model, side, metadata])
  useEffect(() => declareControls(comparing ? [unchangedControl] : []), [comparing, declareControls])
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const toggle = useCallback(
    (key: string) =>
      setExpanded(previous => {
        const next = new Set(previous)
        if (!next.delete(key)) next.add(key)
        return next
      }),
    [],
  )
  // The Changes scope already leaves unchanged rows out; the control folds the All scope's.
  const on = comparing && props.scope === undefined && props.controls.unchanged === 'fold'
  const changed = useMemo(
    () =>
      on
        ? changedRows(side === 'diff' ? view : buildModel(model, 'diff', metadata), [
            buildModel(model, 'before', metadata),
            buildModel(model, 'after', metadata),
          ])
        : new Set<string>(),
    [on, side, view, model, metadata],
  )
  const folding: Folding = {on, changed, expanded, toggle}
  if (!view.policies.length) {
    return <EmptyDomain title="No runtime security policies">This revision declares no policies.</EmptyDomain>
  }
  const frame: Frame = {
    props,
    side,
    comparing,
    strength: item => (!comparing ? 0 : props.emphasis(item.row, item.row.id)),
  }
  // Neighbouring rows marked the same way in the diff join into one run (`Rows`).
  // The content root starts at the top of the frame: the host's summary bar, not a line here, summarizes the policies.
  return (
    <div className="rp-view pk-stage" data-side={side} data-comparing={comparing ? '' : undefined} data-projections-content="">
      {view.deployment.length > 0 && (
        <Group title="Agent and kernels" icon="host" className="rp-panel" flush>
          <ul className="rp-table rp-list" data-projections-unit="">
            <Rows
              items={view.deployment}
              frame={frame}
              folding={folding}
              noun={deploymentNoun}
              render={(item, run) =>
                item.entity.kind === 'agent' ? (
                  <Agent key={item.row.id} agent={item} frame={frame} run={run} />
                ) : (
                  <Kernel key={item.row.id} kernel={item} frame={frame} run={run} />
                )
              }
            />
          </ul>
        </Group>
      )}
      <Group title="Policies" icon="policy" className="rp-panel" flush>
        <ul className="rp-table rp-list" data-projections-unit="">
          <Head frame={frame} cells={['Policy', 'Applies to']} status={statusStrength(view.policies, frame)} />
          <Rows
            items={view.policies}
            frame={frame}
            folding={folding}
            noun={() => ['policy', 'policies']}
            render={(policy, run) => <Policy key={policy.row.id} policy={policy} frame={frame} run={run} />}
          />
        </ul>
      </Group>
      {view.workloads.length > 0 && (
        <Group title="Workloads" icon="workload" className="rp-panel" flush>
          <ul className="rp-table rp-list" data-projections-unit="">
            <Head frame={frame} cells={['Workload', 'Covered by']} status={statusStrength(view.workloads, frame)} />
            <Rows
              items={view.workloads}
              frame={frame}
              folding={folding}
              noun={() => ['workload', 'workloads']}
              render={(workload, run) => <Workload key={workload.row.id} workload={workload} frame={frame} run={run} />}
            />
          </ul>
        </Group>
      )}
      {/* A category is one table of hook lanes, each headed by its hook, then its column headers. A lane is taller than
          its fold, so even one unchanged hook folds. */}
      {view.categories.map(category => (
        <Group key={category.id} title={category.title} icon={category.icon} className="rp-panel" flush>
          <div className="rp-table rp-lanes">
            {foldUnchanged(category.hooks, hook => folding.changed.has(hook.row.id), folding.on, folding.expanded, 1).map(entry =>
              entry.type === 'item' ? (
                <Lane key={entry.item.row.id} hook={entry.item} frame={frame} />
              ) : (
                <UnchangedFold key={`fold:${entry.key}`} entry={entry} noun={['hook', 'hooks']} folding={folding} as="div" />
              ),
            )}
          </div>
        </Group>
      ))}
    </div>
  )
}
