// The one order IDs and keys sort by. A primitive the SDK uses itself (its comparison rows, summaries and generated
// values) and the kit builds on (its layout, tables and palettes), so it lives here. It is internal: the `/order` entry
// isn't part of `@githubnext/projections-sdk`, which re-exports other entries only; the kit exports `compareIds`.

/** Code-unit order, the same order the Engine uses for IDs. */
export function compareIds(left: string, right: string): number {
  if (left < right) return -1
  if (left > right) return 1
  return 0
}
