// The renderer kit's framework-free entry: the comparison model, step timeline and staged motion, ELK graph layout,
// arrow routing, diff mode, card text metrics, change status, palettes and presentation helpers. Nothing here (or
// anything it imports) imports React; the components and hooks are `./react` (src/react.ts).
export * from './model.js'
export * from './timeline.js'
export * from './stages.js'
export * from './policy/emphasis.js'
export {emphasisThresholds} from './constants.js'
export * from './motion.js'
export * from './layout.js'
export {boxEdgeTurn, corridorLanes, corridorWidth, type CorridorRun, type EdgeTurn} from './edge-arrows/corridor.js'
export {NoRouteError, boxEdge, routeBoxEdge, type BlockedBoxEdge, type BoxEdge, type BoxEdgeOptions} from './edge-arrows/box-edge.js'
export {boundaryAround, boundaryCornerClearance, boundaryGutter, boundaryPadding, type ArrowBoundary} from './edge-arrows/boundaries.js'
export {boundaryGaps, gapCentre, type BoundaryGap, type GapRun, type GapRunEnd} from './edge-arrows/gaps.js'
export {gapLanes} from './edge-arrows/gap-lanes.js'
export {gapAlignedPort} from './edge-arrows/gap-alignment.js'
export * from './edge-arrows.js'
export * from './arrowhead.js'
export * from './border.js'
export * from './splines.js'
export * from './routes/s-bend.js'
export * from './routes/ports.js'
export * from './routes/tracks.js'
export * from './routes/smooth.js'
export * from './routes/crossings.js'
export * from './routes/turns.js'
export {createGraphTransition} from './graph-transition/create.js'
export {smoothJoins} from './graph-transition/morph.js'
export type * from './graph-transition.js'
export * from './emphasis.js'
export * from './domain.js'
export * from './diff/model.js'
export * from './diff/fields.js'
export * from './diff/lines.js'
export * from './diff/relationship-lines.js'
export * from './diff/prose-diff.js'
export * from './diff/list-diff.js'
export {detailField, detailLines, detailPassage, sidesOf, type DetailSides} from './details.js'
export * from './card-text.js'
export * from './diff-card/metrics.js'
export {diffCardText} from './diff-card/text.js'
export {transitionArrow, transitionOnOneLine, transitionText} from './diff-card/transition.js'
export {svgStatusWidth} from './svg-status.js'
export * from './counts.js'
export * from './card-icons.js'
export * from './wrap.js'
export * from './separator-runs.js'
export * from './cut.js'
export * from './legend.js'
export * from './identifiers.js'
export * from './surfaces.js'
export {focusContainers, focusedIds, placedAttribute} from './focus.js'
export {changesScope, foldList, foldPrefix, isFold, keptBeyondScope, listedCount, scopedModel, showsNoChanges} from './scope.js'
export * from './mass-fold.js'
export {changedEnds, drawnItem, drawnSize, drawsChange, nothingDrawn, totalDrawn, type DrawnLink, type DrawnRow} from './drawn.js'
export {followContext, placingContext} from './scope-context.js'
export {layoutFilter, partOwners} from './scope-filter.js'
export type {ContextPaths} from './scope-context.js'
export type {ChangesScope, Folded, ScopedModel, ScopedParts, ScopeView} from './scope.js'
export * from './summary.js'
export {listCap, type ListCap} from './list-cap.js'
export {cardBox, drawnEdge, edgeEnd, raisedEdges, type OrderedEdge} from './graph-canvas/edges.js'
export {relationshipFieldLines} from './graph-canvas/relationship-fields.js'
export {edgeLabels, edgeLabelStudy, kindWords, labelText, noEdgeLabels} from './graph-canvas/edge-labels.js'
export type {
  EdgeLabel,
  EdgeLabelContext,
  EdgeLabelFallback,
  EdgeLabelKey,
  EdgeLabelPart,
  EdgeLabelScope,
  EdgeLabelStudy,
  EdgeLabelTone,
  KindLabel,
  LabelledEdge,
  ParallelLabels,
} from './graph-canvas/edge-labels.js'
export {pathSpline, straightRuns, type StraightRun} from './graph-canvas/edge-label-runs.js'
export {canvasTextMeasure, compactShapes, labelRoutes, pillSize, placeEdgeLabels} from './graph-canvas/edge-label-placement.js'
export type {
  EdgeLabelObstacles,
  EdgeLabelRequest,
  LabelBox,
  PlacedEdgeLabel,
  RoutedEdge,
  ShapeLimit,
  TextMeasure,
} from './graph-canvas/edge-label-placement.js'
export {badgeMetrics, badgeText, pillMetrics, placeBadges, textPill} from './graph-canvas/badges.js'
export type {CardAccent, CardBadge} from './graph-canvas/badges.js'
export * from './controls.js'
export * from './table.js'
export * from './table-controls.js'
export * from './fit.js'
export * from './zoom.js'
export * from './palette.js'
export * from './tone.js'
export * from './type-roles.js'
export * from './shared-scale.js'
export * from './categories.js'
export * from './count-fact.js'
export {
  variedBeyond,
  variedBeyondLabel,
  variedName,
  variedValue,
  variedWithin,
  variedWords,
} from '@githubnext/projections-renderer-sdk/presentation'
export {plainProse, proseSpans} from '@githubnext/projections-schemas'
// The document types the kit's functions take, so a renderer built on the kit needn't import them from the schemas too.
export type {Entity, Extraction, ProseSpan, Relationship} from '@githubnext/projections-schemas'
export {token, tokenVar} from '@githubnext/projections-renderer-sdk/protocol'
export type {
  ColorTokenName,
  FontSizeStep,
  FontWeightStep,
  IconName,
  RadiusStep,
  SpaceStep,
} from '@githubnext/projections-renderer-sdk/protocol'
