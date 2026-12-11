// The renderer kit's React entry: the renderer shell (`mountRenderer`), the graph canvas, presentation and layout
// components, and the hooks. React and react-dom are peer dependencies. Everything framework-free is the kit's main
// entry (src/index.ts), which a React renderer imports beside this one.
export {
  type DetailsContext,
  type DetailsOf,
  type RendererExtraction,
  type RendererProps,
  type MountOptions,
  type ViewOptions,
} from './react/shell/props.js'
export {mountRenderer, useControlActions} from './react/shell/mount.js'
export {KitRenderer} from './react/shell/kit-renderer.js'
export {
  useFrameFill,
  useFrameSizing,
  useFrameViewport,
  useStageInset,
  useStageInsetTop,
  useStageInsetBottom,
  useStageCover,
  useStageHeightCap,
  useContentAspect,
  usePaintGate,
  usePaintHold,
  useSelectable,
  HeldPane,
  useHeldPane,
  Comparing,
  useComparing,
  statusRoomFor,
  useDiffEmphasis,
} from './react/shell/frame.js'
export * from './react/select-control.js'
export * from './react/components.js'
export * from './react/absent.js'
export * from './react/no-changes.js'
export * from './react/shared-scale.js'
export * from './react/categories.js'
export * from './react/chip.js'
export * from './react/chips.js'
export * from './react/status-tab.js'
export * from './react/generated.js'
export * from './react/diff-components.js'
export {ListChangeMark} from './react/value-change-parts.js'
export * from './react/facts.js'
export {ProseDiff} from './react/prose-diff.js'
export * from './react/fields.js'
export * from './react/matrix-grid.js'
export * from './react/icons.js'
export {CardIconGlyph} from './react/graph-canvas/card-icon.js'
export {Fold, useFolds} from './react/fold.js'
export {useScopeKept} from './react/shell/scope.js'
export {useMassFolds, type MassFolding} from './react/mass-folds.js'
export {IdentifierText} from './react/identifiers.js'
export {BreakableText} from './react/breakable.js'
export * from './react/layout-components.js'
export type {GroupCount} from './react/group-count.js'
export * from './react/type.js'
export {SlantedHeading, useSlantedHeadings} from './react/slanted-headings.js'
export {DataTable, useTableProps} from './react/data-table.js'
export type {DataTableColumn, DataTableProps, TablePropsSource} from './react/data-table.js'
export {graphCanvasControls, graphCanvasPace, graphEntityLimit} from './react/graph-canvas/props.js'
export type {GraphAnchor, GraphCanvasProps} from './react/graph-canvas/props.js'
export {GraphCanvas} from './react/graph-canvas/canvas.js'
export {EdgeOrigins, edgeOriginRadius, type EdgeOrigin} from './react/graph-canvas/edge-origins.js'
export {EdgeLabelKeyNote, EdgeLabelLayer} from './react/graph-canvas/edge-labels.js'
export {CardChangeMarks, cardCornerRadius} from './react/graph-canvas/card-change.js'
export {useBorderWidths} from './react/border.js'
export {useDomainIndex} from './react/domain.js'
export {useFitScale} from './react/fit.js'
export {useCoveredPadding, useScrolledPadding} from './react/covered-padding.js'
export {useLegend} from './react/legend.js'
export {DrawnContext, useDrawnItem, useDrawnPart, useDrawnWithin} from './react/drawn-report.js'
export {useSummaryNouns} from './react/summary.js'
export {useOpeningFloor, useScrollAnchor, useStageZoom} from './react/zoom.js'
