// The sizes, costs and limits `boxEdge` routes by among cards and the boundaries round them, in drawing units.

/** How far routes keep off a boundary's outline, except where they cross it, and off its heading. */
export const boundaryGutter = 12
/** How far a boundary's heading sits in from its outline's left and top (`boundaryAround`). */
export const boundaryHeadingInset = 16
/** How steep a stretch may be, as the ratio of its rise to its length, and still run along an outline's side. */
export const alongSlope = 0.4
/** What crossing an outline costs a course on the grid, so it crosses one only to enter or leave its boundary. */
export const outlineCrossingCost = 40
/** What running near an outline costs a course, a unit, so with room it takes the middle of a gap. */
export const outlineBesideCost = 0.25
/** How near an outline, in gutters (`boundaryGutter`), a course's run counts as near it for `outlineBesideCost`. */
export const outlineNearGutters = 3
/** The straight stub a course on the grid leaves its source by before it may turn. */
export const departureStub = 14
/** What a turn costs a course on the grid, against its length: fewer turns over a slightly shorter way. */
export const turnCost = 28
/**
 * How far a run may go along an outline, within `boundaryGutter` of it, before a route counts as running along it: a
 * crossing is never this long, and it stays inside the renderer check's limit (`link-craft`, 12 units within 8 of an
 * outline) by one sample (`respectsBoundaries` samples every 4 units).
 */
export const alongLimit = 8
/**
 * How far a run may sit off its gap's centre line, or off square to it, and still count as on it (`gapLegCost`): the
 * rounding of a route's arithmetic, not a looseness in the rule.
 */
export const gapTolerance = 0.01
/** The closest `gapLanes` packs routes that share a gap beside a port-fixed shaft, before it stops keeping clear of it. */
export const minimumLaneSpacing = 2
