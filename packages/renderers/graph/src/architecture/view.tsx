import {useMemo, useState} from 'react'
import {boundaryNouns, countText, entityKindLine, type SummaryNouns} from '@githubnext/projections-renderer-kit'
import type {GraphAnchor, RendererProps} from '@githubnext/projections-renderer-kit/react'
import type {Entity} from '@githubnext/projections-schemas'
import {defineControls, type SubjectIconName} from '@githubnext/projections-renderer-sdk/protocol'
import {FactGraph} from '../fact-graph.js'
import {drawnKinds, withRelationships} from '../facts.js'
import {architectureBoundaryKinds, architectureView, isSynthetic} from './collapse.js'
import {aspireSubtitle, conditionFields} from './conditions.js'
import {replacement} from './replacement.js'

/**
 * Containment is drawn as boundaries, so it is no figure of the summary bar, which counts the components by kind; nor
 * are modules, packages and AppHosts that are only boundaries round them (see `boundaryNouns`).
 */
export const architectureNouns = (model: RendererProps['model']): SummaryNouns => ({
  contains: false,
  ...boundaryNouns(model, architectureBoundaryKinds),
})

/**
 * The subject of each boundary kind the presentation draws (`architectureBoundaryKinds`): a module, a package, and an
 * Aspire AppHost, which hosts the app's resources.
 */
const boundaryIcons: Readonly<Record<string, SubjectIconName>> = {module: 'module', package: 'package', 'app-host': 'host'}
const boundaryIcon = (kind: string): SubjectIconName | undefined => (Object.hasOwn(boundaryIcons, kind) ? boundaryIcons[kind] : undefined)

/**
 * The subject of each resource kind of an Aspire app model (`aspire-app-model`, whose kinds name what each `Add*` call
 * adds): a project or external service is a service, an executable a program, a container a workload, a database,
 * database server, cache or storage a store, a broker, queue, topic or subscription a channel of messages, and a
 * parameter or connection string a setting (a secret parameter a credential). An environment or other resource draws
 * none. Only a document with an AppHost is an Aspire app model: another extraction's `project` may be code, not a
 * service.
 */
const aspireIcons: Readonly<Record<string, SubjectIconName>> = {
  project: 'host',
  'external-service': 'host',
  executable: 'application',
  container: 'workload',
  database: 'schema',
  'database-server': 'schema',
  cache: 'schema',
  storage: 'schema',
  broker: 'event',
  queue: 'event',
  topic: 'event',
  subscription: 'event',
  parameter: 'setting',
  'connection-string': 'setting',
}
function aspireIcon(entity: Entity): SubjectIconName | undefined {
  if (entity.kind === 'parameter' && entity.data?.secret === true) return 'credential'
  return Object.hasOwn(aspireIcons, entity.kind) ? aspireIcons[entity.kind] : undefined
}

/** For an architecture large enough to collapse its unchanged boundaries, whether to show them all. */
const componentsControls = defineControls([
  {
    id: 'components',
    label: 'Every component',
    description: 'Show every component instead of collapsing unchanged boundaries into summary cards',
    type: 'toggle',
    group: 'components',
    groupLabel: 'Components',
    default: false,
  },
])

/**
 * Module boundaries around their components. A large comparison (see `architectureView`) collapses each unchanged
 * boundary into a summary card that names it and counts its components, and the unchanged components of a changed one
 * into a card beside its changes; activating the card expands it, and a card in its place collapses it again. Selecting a hidden component, or a link joined to a summary card, expands what it
 * belongs to. One revision draws every component up to `oneRevisionCollapseAbove`, and the canvas opens at the readable
 * text floor on the start of a large one.
 */
export function ArchitectureRenderer(props: RendererProps) {
  const {model, selectedId, onSelect, locale} = props
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  // The card activated last, which the next view keeps in place (see `GraphAnchor`).
  const [anchor, setAnchor] = useState<GraphAnchor>()
  const [document, setDocument] = useState(model)
  if (document !== model) {
    setDocument(model)
    setExpanded(new Set())
    setAnchor(undefined)
  }
  const all = props.controls.components === true
  const focused = props.focusRequest?.id
  const pinned = useMemo(() => new Set(focused ? [focused] : []), [focused])
  // Only the relationships the **Relationships** control draws join summary cards.
  const kinds = useMemo(() => drawnKinds(model, 'architecture'), [model])
  const shown = kinds.length > 1 ? String(props.controls.relationships ?? 'all') : 'all'
  const drawn = useMemo(() => withRelationships(model, shown), [model, shown])
  const view = useMemo(() => architectureView(drawn, all ? 'all' : expanded, pinned), [drawn, all, expanded, pinned])
  const extraControls = view.collapsible ? componentsControls : undefined
  // A component selected elsewhere (the host's table, the other pane) opens the boundary that hides it.
  // Activating a card, or opening the card that hides a component, keeps that card's place on screen.
  const activate = (boundaries: readonly string[]) => {
    const [id, card] = [...view.cards].find(([, candidate]) => !candidate.open && boundaries.includes(candidate.boundary)) ?? []
    if (id && card) setAnchor({from: id, to: replacement(card)})
    setExpanded(new Set([...expanded, ...boundaries]))
  }
  const hiding = selectedId === null ? undefined : view.hidden.get(selectedId)
  if (hiding !== undefined) activate([hiding])
  const select = (id: string | null) => {
    const card = id === null ? undefined : view.cards.get(id)
    const link = id === null ? undefined : view.links.get(id)
    if (card) {
      const next = new Set(expanded)
      if (card.open) next.delete(card.boundary)
      else next.add(card.boundary)
      setAnchor({from: id!, to: replacement(card)})
      setExpanded(next)
    } else if (link) activate(link)
    else onSelect(id)
  }
  const kindLine = useMemo(
    () => (entity: Entity) => {
      const card = view.cards.get(entity.id)
      if (!card) return undefined
      if (card.rest && !card.open) return entityKindLine('unchanged')
      const boundary = view.model.entities.find(row => row.id === card.boundary) ?? model.entities.find(row => row.id === card.boundary)
      const kind = (boundary?.after ?? boundary?.before)?.kind ?? 'module'
      return card.open ? entityKindLine(kind) : {...entityKindLine(kind), note: countText(card.count, 'component', 'components', locale)}
    },
    [view.cards, view.model, model, locale],
  )
  // The boundaries the presentation knows lead with their subject (`kindIcon`), and so does a summary card that names one;
  // so do an Aspire app model's resources.
  const aspire = useMemo(() => model.entities.some(row => (row.after ?? row.before)?.kind === 'app-host'), [model])
  const kindIcon = useMemo(
    () => (entity: Entity) => {
      const card = view.cards.get(entity.id)
      if (!card) return boundaryIcon(entity.kind) ?? (aspire ? aspireIcon(entity) : undefined)
      if (card.rest && !card.open) return undefined
      const boundary = view.model.entities.find(row => row.id === card.boundary) ?? model.entities.find(row => row.id === card.boundary)
      return boundaryIcon((boundary?.after ?? boundary?.before)?.kind ?? 'module')
    },
    [view.cards, view.model, model, aspire],
  )
  // An Aspire resource's card says when it applies, unless the diff lists its condition's change (`aspireSubtitle`).
  const diff = props.diff && props.comparing
  const kindSubtitle = useMemo(() => (aspire ? aspireSubtitle(model, diff) : undefined), [aspire, model, diff])
  const syntheticAction = (entity: Entity) => {
    const card = view.cards.get(entity.id)
    if (!card) return undefined
    const name = view.model.entities.find(row => row.id === card.boundary) ?? model.entities.find(row => row.id === card.boundary)
    const boundary = (name?.after ?? name?.before)?.label ?? card.boundary
    const components = countText(
      card.count,
      card.rest ? 'unchanged component' : 'component',
      card.rest ? 'unchanged components' : 'components',
      locale,
    )
    return {label: `${card.open ? 'Collapse' : 'Show'} ${components} of ${boundary}`, expanded: card.open}
  }
  return (
    <div className="architecture-view">
      <FactGraph
        {...props}
        document={model}
        extraControls={extraControls}
        model={view.model}
        anchor={anchor}
        onSelect={select}
        compound={architectureBoundaryKinds}
        kindLine={kindLine}
        kindIcon={kindIcon}
        kindSubtitle={kindSubtitle}
        leadingFields={aspire ? conditionFields : undefined}
        prose={entity => (entity.kind === 'collapse' || entity.kind === 'unchanged') && isSynthetic(entity.id)}
        synthetic={isSynthetic}
        syntheticAction={syntheticAction}
        source={model}
      />
    </div>
  )
}
