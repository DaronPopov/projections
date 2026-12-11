import type {Entity, Relationship} from '@githubnext/projections-schemas'
import type {EntityChange} from '@githubnext/projections-renderer-sdk/presentation'
import type {ComparisonModel, ModelStep} from '@githubnext/projections-renderer-kit'
import {sideOf} from './kinds.js'

/** NuGet's relationship from a project to each target framework it builds for. */
export const targetsKind = 'targets'

/** Data key of a folded framework card's framework, which the card shows at the right of its kind line. */
export const foldedFrameworkKey = 'targetFramework'

/** The framework a folded framework card shows beside its project's name: the framework's label. */
export function foldedFramework(entity: Entity): string | undefined {
  const framework = entity.data?.[foldedFrameworkKey]
  return typeof framework === 'string' ? framework : undefined
}

/** The model with projects folded into their target frameworks (see `foldTargetFrameworks`), and what left it. */
export interface Folded {
  model: ComparisonModel
  /** Each folded project row and the framework row whose card shows it. */
  projects: ReadonlyMap<string, string>
  /** The `targets` relationships between them. */
  relationships: ReadonlySet<string>
}

/**
 * The model with each NuGet project and its one target framework drawn as one card, when every project targets
 * exactly one framework, the same row in both revisions, and neither changes by itself (both exist in the same
 * revisions, and neither is modified or renamed). The card is the framework's (whose `direct-dependency` relationships it draws,
 * and which selecting it selects), shown as its project: the project's kind and name, with the framework at the right
 * of its kind line, where a package shows its version. That saves a column of framework cards that would each repeat
 * their project, so the common .NET graph reads project, packages, transitive packages. A project with several
 * frameworks, a framework that changes, or a framework without a project keeps every project and framework a card, in
 * every project, so the packages each project pulls in line up in one column. Steps leave out the folded projects and
 * their `targets` relationships.
 */
export function foldTargetFrameworks(model: ComparisonModel): Folded {
  const none: Folded = {model, projects: new Map(), relationships: new Set()}
  const frameworks = model.entities.filter(row => sideOf(row).kind === 'target-framework')
  if (!frameworks.length) return none
  const rows = new Map(model.entities.map(row => [row.id, row]))
  const {projectsOf, frameworksOf, targets, between} = targetRows(model)
  const sameRevisions = (a: EntityChange<unknown>, b: EntityChange<unknown>) =>
    Boolean(a.before) === Boolean(b.before) && Boolean(a.after) === Boolean(b.after)
  const projects = new Map<string, string>()
  for (const framework of frameworks) {
    const owners = [...(projectsOf.get(framework.id) ?? [])]
    const project = owners.length === 1 && owners[0] !== undefined ? rows.get(owners[0]) : undefined
    const foldable =
      project !== undefined &&
      sideOf(project).kind === 'project' &&
      frameworksOf.get(project.id)?.size === 1 &&
      sameRevisions(project, framework) &&
      [project, framework].every(row => row.status !== 'modified' && row.renamed !== true) &&
      // The project targets the framework in every revision both are in: it arrives and leaves with them, if at all.
      sameTarget(between.get(`${project.id}>${framework.id}`), project)
    if (!foldable) return none
    projects.set(project.id, framework.id)
  }
  const shownAs = new Map([...projects].map(([project, framework]) => [framework, project]))
  const entityRow = {before: new Map(model.entityRow.before), after: new Map(model.entityRow.after)}
  for (const side of ['before', 'after'] as const) {
    for (const [id, row] of entityRow[side]) {
      const framework = projects.get(row)
      if (framework) entityRow[side].set(id, framework)
    }
  }
  // A framework's card shows its project: the project's kind and name, the framework beside them.
  const asProject = (row: EntityChange<Entity>): EntityChange<Entity> => {
    const project = rows.get(shownAs.get(row.id) ?? '')
    if (!project) return row
    const show = (framework: Entity | undefined, owner: Entity | undefined) =>
      framework &&
      owner && {
        ...framework,
        kind: owner.kind,
        label: owner.label,
        data: {...framework.data, [foldedFrameworkKey]: framework.label},
      }
    const before = show(row.before, project.before),
      after = show(row.after, project.after)
    return {...row, ...(before ? {before} : {}), ...(after ? {after} : {})}
  }
  const folded = {projects, relationships: targets}
  return {
    ...folded,
    model: {
      ...model,
      entities: model.entities.filter(row => !projects.has(row.id)).map(asProject),
      relationships: model.relationships.filter(row => !targets.has(row.id)),
      entityRow,
      steps: withoutFolded(model.steps, folded),
      ...(model.reverseSteps ? {reverseSteps: withoutFolded(model.reverseSteps, folded)} : {}),
    },
  }
}

/** The `targets` relationship rows, and the project rows targeting each framework row and the framework rows of each project. */
function targetRows(model: ComparisonModel) {
  const projectsOf = new Map<string, Set<string>>()
  const frameworksOf = new Map<string, Set<string>>()
  const targets = new Set<string>()
  /** The `targets` rows between a project and a framework, by `project>framework`. */
  const between = new Map<string, EntityChange<Relationship>[]>()
  for (const row of model.relationships) {
    if (sideOf(row).kind !== targetsKind) continue
    targets.add(row.id)
    for (const side of ['before', 'after'] as const) {
      const relationship = row[side]
      const from = relationship && model.entityRow[side].get(relationship.from),
        to = relationship && model.entityRow[side].get(relationship.to)
      if (!from || !to) continue
      projectsOf.set(to, new Set([...(projectsOf.get(to) ?? []), from]))
      frameworksOf.set(from, new Set([...(frameworksOf.get(from) ?? []), to]))
      const pair = between.get(`${from}>${to}`) ?? []
      if (!pair.includes(row)) between.set(`${from}>${to}`, [...pair, row])
    }
  }
  return {projectsOf, frameworksOf, targets, between}
}

/** Whether one unmodified `targets` row joins a project to its framework, in exactly the revisions the project is in. */
function sameTarget(rows: readonly EntityChange<Relationship>[] | undefined, project: EntityChange<Entity>): boolean {
  const [row] = rows ?? []
  return (
    rows?.length === 1 &&
    row !== undefined &&
    row.status !== 'modified' &&
    Boolean(row.before) === Boolean(project.before) &&
    Boolean(row.after) === Boolean(project.after)
  )
}

/** Steps without the projects and relationships a fold removed. */
export function withoutFolded<S extends Pick<ModelStep, 'entities' | 'relationships'>>(
  steps: readonly S[],
  folded: Pick<Folded, 'projects' | 'relationships'>,
): S[] {
  if (!folded.projects.size) return [...steps]
  return steps.map(step => ({
    ...step,
    entities: step.entities.filter(id => !folded.projects.has(id)),
    relationships: step.relationships.filter(id => !folded.relationships.has(id)),
  }))
}
