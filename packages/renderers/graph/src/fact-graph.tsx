// The graph, DAG and architecture presentations: the staged graph canvas with the card facts a definition asks for.
import {useEffect, useMemo} from 'react'
import {GraphCanvas, graphCanvasControls, useLegend, type GraphCanvasProps} from '@githubnext/projections-renderer-kit/react'
import {edgeLabelStudy, type ComparisonModel, type KindLabel} from '@githubnext/projections-renderer-kit'
import type {RendererControl, SubjectIconName} from '@githubnext/projections-renderer-sdk/protocol'
import {relationshipKindLabels, type Entity} from '@githubnext/projections-schemas'
import type {EntityChange} from '@githubnext/projections-renderer-sdk/presentation'
import {labelsInWords} from './label-font.js'
import {cardChanges, cardFacts, drawnKinds, factControls, factFields, parallelKinds, pointerField, withRelationships} from './facts.js'

/**
 * A graph whose cards can show a data field's text as a subtitle, the icon a field names before their kind, and its values as badges or labels, be sized by a
 * numeric field and colored by kind or a data field, and whose relationships can be limited to one kind and colored by
 * kind, all described in the host legend (see `factControls`). A modified card lists its changed data fields in the diff.
 */
export function FactGraph(
  props: GraphCanvasProps & {
    /** The whole document, when `model` is a view of it (collapsed boundaries): facts, controls and colors come from it. */
    document?: ComparisonModel
    /** The presentation's own controls, declared after the canvas's and before the card facts'. */
    extraControls?: readonly RendererControl[] | undefined
    /**
     * The subject icon for a kind the presentation knows (an architecture's `module` boundary), for a card or boundary
     * whose data names none through the **Icon** control.
     */
    kindIcon?: ((entity: Entity) => SubjectIconName | undefined) | undefined
  },
) {
  const {document, extraControls, kindIcon, ...canvas} = props
  const {rendererName, declareControls, controls, colorMode} = canvas
  const model = document ?? canvas.model
  const fields = useMemo(() => factFields(model), [model])
  const kinds = useMemo(() => drawnKinds(model, rendererName), [model, rendererName])
  // Two cards linked by relationships of different kinds draw them in their kinds' colors from the start.
  const parallel = useMemo(() => parallelKinds(model, kinds), [model, kinds])
  const declared = useMemo(
    () => [...graphCanvasControls, ...(extraControls ?? []), ...factControls(fields, kinds, parallel)],
    [extraControls, fields, kinds, parallel],
  )
  useEffect(() => declareControls(declared), [declareControls, declared])
  const option = (id: string, fallback = 'none') => String(controls[id] ?? fallback)
  const badges = option('badges'),
    labels = option('labels'),
    colorBy = option('colorBy'),
    subtitle = option('subtitle'),
    icon = option('icon'),
    sizeBy = option('sizeBy'),
    highlights = option('highlights'),
    tags = option('tags')
  const shown = kinds.length > 1 ? option('relationships', 'all') : 'all'
  const drawn = useMemo(() => (shown === 'all' ? kinds : kinds.filter(kind => kind === shown)), [kinds, shown])
  const colored = (controls.relationshipColors ?? parallel) === true && drawn.length > 1
  const {locale} = canvas
  const facts = useMemo(
    () =>
      cardFacts(model, {badges, labels, highlights, tags, colorBy, subtitle, icon, sizeBy, kinds: colored ? drawn : [], colorMode, locale}),
    [model, badges, labels, highlights, tags, colorBy, subtitle, icon, sizeBy, colored, drawn, colorMode, locale],
  )
  // Diff mode: a modified card's changed data fields, except those the card itself marks as changed.
  const changedFields = useMemo(() => {
    const pointers = [sizeBy, badges, labels, highlights, tags].map(pointerField).filter((field): field is string => field !== undefined)
    return (row: EntityChange<Entity>) => cardChanges(row, pointers, locale)
  }, [sizeBy, badges, labels, highlights, tags, locale])
  // Only the chosen kind of relationship is drawn; a presentation that derives its model (architecture) limits it first.
  const graph = useMemo(() => withRelationships(canvas.model, shown), [canvas.model, shown])
  useLegend(props.reportLegend, facts.legend)
  // The icon a card's data names, else, where its data names none (the field absent or empty), the one its kind has. A
  // name the kit doesn't draw stays no icon, as the summary bar warns.
  const cardIcon = useMemo(() => {
    const named = facts.icon
    const field = pointerField(icon)
    if (!kindIcon) return named
    if (!named || field === undefined) return kindIcon
    return (entity: Entity) => {
      const value = entity.data?.[field]
      return value === undefined || value === null || value === '' ? kindIcon(entity) : named(entity)
    }
  }, [facts.icon, kindIcon, icon])
  // A label in words ("Refresh upcoming and missing episodes", a scheduled task's name) is set in sans, as words; one
  // that is code (`TmdbRefreshUpcomingEpisodes`) stays monospace (`labelsInWords`). A presentation's own prose cards (a
  // collapsed boundary's summary) stay sans.
  const presentationProse = canvas.prose
  const labelInWords = useMemo(() => {
    const words = labelsInWords(graph)
    return (entity: Entity) => presentationProse?.(entity) === true || words(entity)
  }, [graph, presentationProse])
  // Edge labels (design study) name a kind by the label a declared vocabulary gives it, never by its identifier.
  const relationshipKindLabel = useMemo(() => declaredKindLabel(model, edgeLabelStudy().vocabularies), [model])
  // A synthetic card (a collapsed boundary's summary) carries the facts its presentation gives it in its `data`.
  return (
    <GraphCanvas
      changedFields={changedFields}
      {...canvas}
      model={graph}
      badges={facts.badges}
      accent={facts.accent}
      subtitle={facts.subtitle}
      icon={cardIcon}
      prose={labelInWords}
      detail={facts.detail ?? canvas.detail}
      relationshipColor={facts.relationshipColor}
      relationshipKindLabel={relationshipKindLabel}
    />
  )
}

/**
 * A relationship kind's label as the vocabularies the extractions declare give it (`relationshipKindLabels`), with the
 * study's page-wide ones (`EdgeLabelStudy.vocabularies`); none when no declared vocabulary names the kind.
 */
function declaredKindLabel(model: ComparisonModel, studied: readonly string[] = []): ((kind: string) => KindLabel | undefined) | undefined {
  const names = [...new Set([...(model.after.vocabularies ?? []), ...(model.before.vocabularies ?? []), ...studied])]
  const tables = names.flatMap(name => {
    const table = relationshipKindLabels[name]
    return table ? [table] : []
  })
  if (!tables.length) return undefined
  return kind => {
    const declared = tables.map(table => table[kind]).find(label => label !== undefined)
    return declared && {text: declared.label, ...(declared.code ? {code: true as const} : {})}
  }
}
