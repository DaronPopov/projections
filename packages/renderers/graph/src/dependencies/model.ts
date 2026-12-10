import type {ScheduledStep} from '@githubnext/projections-renderer-sdk/presentation'
import {compareIds, isChanged, type ComparisonModel} from '@githubnext/projections-renderer-kit'
import {collapse, summaryCards} from './collapse.js'
import {dependencyGraph} from './graph.js'
import {foldTargetFrameworks, withoutFolded} from './fold.js'
import {displayed, summaryOwner} from './kinds.js'
import {hiddenDependents, shownEdges} from './paths.js'
import {withDeclaredRanges} from './ranges.js'
import {withSummaries} from './steps.js'
import {hiddenReach} from './scope.js'

/** Which transitive packages are expanded: every one, or the children of these visible rows. */
export type Expansion = 'all' | ReadonlySet<string>

/**
 * Which dependency edges to draw between shown packages: every one, or each package's primary path (from the package
 * that first pulls it in, nearest the roots) and every dependency added or removed. Left out are only unchanged edges
 * and version-range updates, whose new version the package's own card shows, so every change stays visible while
 * shared packages no longer pull edges across the graph. Only a view of everything leaves edges out: a Changes scope
 * already chose the packages it draws (`dependencyContext`), so it draws every edge between two of them.
 */
export type Paths = 'all' | 'primary'

/** A summary card's changed packages that direct dependencies a view leaves out also reach (`DependencyView.reach`). */
export interface FoldReach {
  /** The changed packages' labels, in ID order. */
  labels: readonly string[]
  /** The direct dependencies left out that reach any of them. */
  dependents: ReadonlySet<string>
}

export interface DependencyView {
  model: ComparisonModel
  schedule: ScheduledStep[]
  /** Workspace members, projects and target frameworks: a project folded into its framework's card is that card. */
  roots: ReadonlySet<string>
  /**
   * Maps each folded row to the card that presents it: a project on its sole target framework's card (see
   * `foldTargetFrameworks`), or a churn package on the card of the visible package pulling it in (see `churn`). Host
   * selection, hover and filter for a folded row resolve to that card.
   */
  folded: ReadonlyMap<string, string>
  /** Packages a root depends on directly. */
  direct: ReadonlySet<string>
  /** Packages hidden inside summary cards. */
  collapsed: number
  /**
   * Unchanged cards that present changed packages folded into them (transitive churn, a Go module's indirect
   * requirements), with how many: they hold those changes rather than changing themselves.
   */
  held: ReadonlyMap<string, number>
  /**
   * Each shown package's dependents that the view doesn't visibly connect to it (`hiddenDependents`): those folded into
   * a summary card, under the Changes scope those it leaves out, and in All those drawn as cards whose edges primary
   * paths leave out. Its card counts them (`+2 dependents`).
   */
  hiddenDependents: ReadonlyMap<string, readonly string[]>
  /**
   * Each summary card's changed packages that direct dependencies the view leaves out also reach (`hiddenReach`), and
   * those direct dependencies: under the Changes scope, a shared package's other dependents, which only its primary
   * path is drawn for (`dependencyContext`). Empty when the view shows every direct dependency.
   */
  reach: ReadonlyMap<string, FoldReach>
  /** Each shown package's dependents and dependencies among shown packages, every edge included. */
  neighbors: ReadonlyMap<string, {dependents: readonly string[]; dependencies: readonly string[]}>
}

/**
 * Dependency graph rows to present: every root and direct dependency, every
 * changed package (a version-less one whose declared range changed, too; see
 * `withDeclaredRanges`) and the endpoints of every changed relationship, with the
 * shortest path that pulls each changed package in, plus the children of
 * expanded rows. Unchanged packages beyond that collapse into one summary card
 * per visible package that pulls them in first, so a large lockfile stays
 * readable. Transitive churn (`churn`) folds the same way, so direct
 * dependency changes stand out and each summary card counts what came or went
 * with it. An expanded package keeps a card
 * with the same ID as its summary, to collapse it again. Everything is ordered
 * by ID, so the same documents always present the same graph. When `input` is
 * a scope of a comparison, `whole` is the comparison: version-less packages show
 * the ranges it declares, the same in every scope.
 */
export function dependencyView(
  input: ComparisonModel,
  schedule: readonly ScheduledStep[],
  expansion: Expansion,
  paths: Paths = 'all',
  whole: ComparisonModel = input,
): DependencyView {
  const ranged = withDeclaredRanges(input, whole)
  const folded = foldTargetFrameworks(ranged.model)
  const {model} = folded
  const steps = withoutFolded(ranged.inSteps(schedule), folded)
  const graph = dependencyGraph(model)
  const {visible, hidden, ownedIn, opened, presented} = collapse(graph, expansion)
  const {summaries, summaryEdges, summaryOf} = summaryCards(graph.rows, ownedIn, opened)
  const entityRow = {before: new Map(model.entityRow.before), after: new Map(model.entityRow.after)}
  for (const row of summaries) {
    entityRow.before.set(row.id, row.id)
    entityRow.after.set(row.id, row.id)
  }
  // A view of everything shows every direct dependency: only a scope of `whole` leaves some out.
  const scoped = whole !== input
  // Both ends drawn, the edge is drawn: a Changes scope draws every edge between its cards.
  const {shown, neighbors, connected} = shownEdges(graph, visible, scoped ? 'all' : paths)
  // An unchanged card that presents a changed package (a version bump it pulls in) carries that change: it is drawn
  // with the change's step and status, but holds it (see `held`) rather than being modified itself.
  const marked = new Set(
    [...presented.values()].filter(id => {
      const row = graph.rows.get(id)
      // Only a card that is itself unchanged: a renamed one keeps its own status.
      return row !== undefined && !isChanged(row)
    }),
  )
  const held = new Map<string, number>()
  for (const [id, card] of presented) {
    const row = graph.rows.get(id)
    if (marked.has(card) && row && isChanged(row)) held.set(card, (held.get(card) ?? 0) + 1)
  }
  const reach = scoped ? foldedReach(whole, graph, presented, summaryOf, visible) : new Map()
  // Read on the whole comparison, so a Changes scope counts the dependents it leaves out.
  const dependents = hiddenDependents(scoped ? dependencyGraph(whole) : graph, visible, folded.projects, connected)
  const collapsed = {
    visible,
    presented,
    marked,
    summaryOf,
    summaries,
    membersOf: (card: string) => {
      const by = summaryOwner(card)
      const maps = [ownedIn.before, ownedIn.after, opened.before, opened.after]
      return [...new Set(maps.flatMap(map => map.get(by) ?? []))]
    },
  }
  return {
    model: {
      ...model,
      entities: [
        ...model.entities
          .filter(row => visible.has(row.id))
          .map(row => (marked.has(row.id) ? {...row, status: 'modified' as const} : row))
          .map(displayed),
        ...summaries,
      ],
      relationships: [...shown, ...summaryEdges],
      entityRow,
      steps: withSummaries(model.steps, graph, collapsed),
      ...(model.reverseSteps ? {reverseSteps: withSummaries(model.reverseSteps, graph, collapsed)} : {}),
    },
    schedule: withSummaries(steps, graph, collapsed),
    roots: graph.rootSet,
    folded: new Map([...folded.projects, ...presented]),
    direct: graph.direct,
    collapsed: hidden.size,
    held,
    hiddenDependents: dependents,
    reach,
    neighbors,
  }
}

/**
 * Each summary card's changed packages, by its ID, that direct dependencies the view leaves out also reach, and those
 * (see `DependencyView.reach`).
 */
function foldedReach(
  whole: ComparisonModel,
  graph: ReturnType<typeof dependencyGraph>,
  presented: ReadonlyMap<string, string>,
  summaryOf: ReadonlyMap<string, string>,
  visible: ReadonlySet<string>,
): Map<string, FoldReach> {
  const reach = new Map<string, {labels: string[]; dependents: Set<string>}>()
  const changed = [...presented.keys()].filter(id => {
    const row = graph.rows.get(id)
    return row !== undefined && isChanged(row)
  })
  if (!changed.length) return reach
  for (const [id, dependents] of hiddenReach(whole, changed.toSorted(compareIds), visible)) {
    const summary = summaryOf.get(presented.get(id) ?? '')
    const row = graph.rows.get(id)
    const label = (row?.after ?? row?.before)?.label
    if (summary === undefined || label === undefined) continue
    const entry = reach.get(summary) ?? {labels: [], dependents: new Set()}
    entry.labels.push(label)
    for (const dependent of dependents) entry.dependents.add(dependent)
    reach.set(summary, entry)
  }
  return reach
}
