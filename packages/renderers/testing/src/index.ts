// Browser-safe entry: types, the built-in checks and the in-document measurements.
export {
  adviceChecks,
  allChecks,
  checkDescriptions,
  checkTitles,
  declaredModes,
  ownCraftChecks,
  ProbeUnanswered,
  runChecks,
  selectedChecks,
} from './checks.js'
export type {CheckDriver, CheckOptions} from './checks.js'
export {
  affordanceFailures,
  cardInsets,
  clickEntity,
  clippedContent,
  contentTop,
  entityTexts,
  identifierFonts,
  entitySamples,
  headerCounts,
  hoveredEntities,
  horizontalOverflow,
  legends,
  selectedEntities,
  settle,
  stageInsets,
  stageSurface,
  styleSystem,
  styleTokens,
  subjectIconPlacements,
  visibleEntities,
} from './measure.js'
export type * from './types.js'
