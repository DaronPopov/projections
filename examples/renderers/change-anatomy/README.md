---
description: 'Prototype renderer for change anatomy: a change''s declarations batched into real edits, signature changes, renames and moves'
---

# Change anatomy renderer (prototype)

The renderer for the [change anatomy](../../extractors/change-anatomy/README.md)
prototype. It reads the change-anatomy comparator's classification
(`metadata.changeAnatomy`) and draws one kit `Group` per batch, real edits
first, each foldable:

- **Real edits** show a line diff of the declaration's printed code, unchanged
  runs folded.
- **Added**, **Removed** and **Signature only** show the signature, old and new.
- **Renames** cluster by each `old → new` their sites follow; **Moves** and
  **Renamed and moved** cluster by pair of files. A cluster of more than three
  sites opens folded to its one line.

The host's summary bar counts each batch
(`9 renames · 1 rename and move · 3 real edits`) and the unchanged declarations
folded away, each figure a filter. Comparisons open in diff mode, the only mode
it has.

`npm run build` builds `dist/`, which is committed so the projection can use it;
`npm test` runs the batching tests, and the renderer checks run on
`scenarios.json` with `projections check`.
