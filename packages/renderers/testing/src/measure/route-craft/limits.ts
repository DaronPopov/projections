/**
 * The limits `routeCraft` measures against, in the route's own drawing units (CSS px at a zoom of 1). They sit a
 * little inside the kit's own (`arrowHeadLeadIn`, `boundaryGutter`, `boundaryPadding`), so a route the kit draws
 * passes with room to spare.
 */
export const routeCraftLimits = {
  /** Shortest straight run of shaft behind an arrowhead's base: no bend directly behind the head. */
  approach: 8,
  /** Least distance behind an arrowhead's base that a route may cross a boundary's outline: room for the head inside it. */
  headRoom: 8,
  /** How near a boundary's outline a route's run counts as running along it. */
  gutter: 8,
  /** How long a run within `gutter` of an outline, and along it, may be: a crossing is never this long. */
  along: 12,
  /** How near a boundary's corner a route may cross its outline. */
  corner: 12,
  /** How far inside a boundary a route must run, and for how long, to count as passing through it. */
  inside: 4,
}
