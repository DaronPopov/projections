# Change anatomy (prototype)

A prototype projection that batches a TypeScript change into what a reviewer
reads and what a reviewer skims: **real edits** first, then additions, removals
and **signature-only** changes, then **renames**, **moves** and
**renamed-and-moved** declarations, folded into one line per rename
(`ServerContext → ViteDevServer · 7 sites`) or per pair of files. Unchanged
declarations are counted and folded away. It is deterministic: no model is
involved.

Three parts, each in its usual place:

- [`extract.mjs`](extract.mjs) and [`anatomy.mjs`](anatomy.mjs), a custom
  extractor: one entity per function, method, class and function-valued constant
  (`<file>#<qualified name>`), parsed with the project's own TypeScript compiler
  API (syntax only: no program or type checker).
- [`change-anatomy.comparator.yaml`](../../comparators/change-anatomy/change-anatomy.comparator.yaml),
  a comparator file that pairs declarations by fingerprint and classifies every
  change.
- [`renderers/change-anatomy`](../../renderers/change-anatomy/README.md), a kit
  renderer showing the batches; the host's summary bar counts them.

[`.projections/change-anatomy.json`](.projections/change-anatomy.json) makes
this directory a nested project that ties them together.

## Fingerprints

Each entity's `data` carries:

- `body`: a hash of the body's syntax tree with comments and formatting gone,
  parameters and locals renamed by first binding position, the declaration's own
  name a placeholder (so recursion survives a rename), and every literal and
  other identifier kept.
- `loose`: the same over signature and body with every other identifier and
  member name replaced by a placeholder too, and `names`, the identifiers it
  replaced in order. Two declarations with equal `loose` differ only in what
  they call things; zipping their `names` (and `locals`) says which name became
  which.
- `signature` (printed) and `shape` (a hash of it without parameter names).
- `text`: the body printed without comments, one statement per line, so the
  renderer can show a real edit's diff and reformatting never counts.
- `file`, `area` (the directory above the file's own), `name`, `container`,
  `locals` and `size` (syntax nodes).

A class's fingerprints cover its fields, heritage and decorators but not its
methods, which are entities of their own.

## Correspondence: why a comparator file

Renames and moves change the entity's ID, so they need matching by fingerprint.
The default comparator matches by ID and `previousIds` only, but a comparator
file's `identity` passes pair whatever is still unmatched when a computed key is
unique on both sides, which is exactly this. Four passes, most specific first:
same name, body and shape in the same `area` (a file renamed with its directory,
kept apart from mirrored copies such as hono's `deno_dist`); same name elsewhere
(a move); same file under another name (a rename); same body anywhere (renamed
and moved); then, for bodies of at least `minimumLooseSize` nodes (12), equal
`loose` (a rename whose body also follows other renames). `classify` then labels
each change, and pairs kept in place whose `loose` is equal become **rename
sites**, grouped by the `old → new` they follow. The result is in
`metadata.changeAnatomy`, step order puts real edits first, and the Engine still
validates every claim.

So the prototype needed no engine change. A production version would want:

- **Similarity, not only equality.** Identity passes pair only on equal keys, so
  a declaration moved _and_ edited stays an addition and a removal. A `claims`
  pass can't express "most similar" either. An engine operation for best-match
  pairing over a similarity score (for example over `names` or token shingles),
  with a threshold and a one-to-one assignment, would cover it.
- **Corroborated small renames.** Bodies under the size floor never pair by
  structure, so `isDestroyed() { return this.destroyed }` → `isClosed()` is
  missed even when the same `destroyed → closed` rename is proven elsewhere in
  the change. That needs a pass that can read earlier passes' renames, a fixed
  point the rules language doesn't have.
- **References from a type checker.** Rename sites are found syntactically.
  Resolving symbols would tell a renamed reference from an unrelated identifier
  that happens to line up, and would cover interfaces and types, which this
  prototype doesn't track.

## Try it

On two commits of any local repository, without adding anything to it:

```sh
node --require packages/cli/node/register.cjs examples/extractors/change-anatomy/history.mjs \
  ../vite - c55efd15db /tmp/anatomy [subdirectory]
projections compare --root examples/extractors/change-anatomy -p change-anatomy \
  --before-extraction /tmp/anatomy/before.json --after-extraction /tmp/anatomy/after.json --trust --png anatomy.png
```

`-` compares the head with its first parent. The tests are
`node --test change-anatomy/test/*.test.mjs` in `examples/extractors`, the
comparator's cases run with
`projections check --root examples/extractors/change-anatomy -p change-anatomy --trust`,
which also runs the renderer checks on its scenarios.

## Limitations

Syntax only; shadowed locals share a position; functions nested in other
functions, object-literal methods and functions passed to calls are part of
their enclosing declaration; interfaces, types and non-function constants are
not tracked; a changed string literal is a real edit even when it only follows a
rename.
