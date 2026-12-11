# Text heuristics audit

A _text heuristic_ guesses what a piece of display text is from its shape
(casing, separators, word counts, word lists, character classes, suffixes) and
then changes how it is drawn or worded: its font, casing, wording, how it is
grouped or coloured. This audit lists every one in the repository as of
`884f754`, records the owner's decisions on them, and plans their removal.

The principle: extractors, vocabularies and definitions declare meaning,
renderers apply it, and an undeclared value gets a fixed, documented default,
never a guess.

Out of scope:

- Parsing source code or configuration in extractors and the Engine. That is
  their job.
- Fitting text to measured width (wrapping, truncation, ellipsis): geometry.
  Line-break opportunities are layout too (decision 2).
- Comparing, sorting or validating IDs as opaque strings, and choosing
  presentation from a declared field (`entity.kind`, a column's `font`, a
  definition's `noun`).
- Pluralising a count with nouns the code itself or a declaration supplies.

## Decisions

The owner's, on 2026-12-11:

1. **No word lists or language rules anywhere in the system.** No English suffix
   rules (plurals, singulars, adjectives), no lists of words that change wording
   or casing. A kind is named by its declared `noun` (definition or vocabulary);
   undeclared, it is the kind as written, with no pluralising and no casing. The
   helpers that do this leave the SDK and the kit. A custom renderer may write
   its own, and nothing blocks it.
2. **Line breaks chosen by text shape are allowed.** Where a value may break
   (after `, . _ / - :`, before a camelCase hump) is layout, not a text
   transform. But it is **one shared kit rule** that every renderer calls, and
   the `text-breaks` check reads the same rule.
3. **No fonts guessed from text.** A font comes from a declaration (a label's
   format and code runs) or from what the code knows it is showing (the host
   built the revision label, so it knows which part is a commit). If a guess is
   ever kept for real value, it must at least be off-switchable through a
   renderer option. This audit found no such case: each has a declared or known
   replacement.
4. **The api renderer's `fieldIsCode` stays.** It is explicit and keyed on the
   api extraction's own schema fields, never on the text of a value: a
   declaration, not a heuristic (see [Borderline](#borderline)).
5. **Checks may keep text heuristics.** A check (the `code-font` craft lint, the
   CLI's churn lint) may classify text to decide what it reports, because it is
   lint only and never changes rendering. Its classifier stays out of rendering
   code: `codeIn` lives in the testing package, and ESLint stops renderer, kit
   and host code importing it (see [Check only](#check-only)).

## Summary

| Area                          | Remove | Layout (consolidate) | Check only | Borderline |
| ----------------------------- | -----: | -------------------: | ---------: | ---------: |
| Built-in renderers            |      7 |                    1 |          0 |          4 |
| Renderer kit                  |      3 |                    1 |          1 |          3 |
| Renderer SDK (`presentation`) |      3 |                    0 |          1 |          1 |
| Renderer testing              |      0 |                    1 |          0 |          0 |
| Host and Inspector            |      4 |                    0 |          0 |          2 |
| CLI and MCP                   |      1 |                    0 |          1 |          1 |
| **Total**                     | **18** |                **3** |      **3** |     **11** |

The largest, in reach and in how much they decide:

1. **Kind nouns** (SDK `humanizeKind`, `kindWords`, `pluralWord`,
   `adjectivalKind`, `sentenceCase`; kit `pluralKind`): every summary, fold,
   scope and legend that names a kind the renderer gave no noun for is worded by
   English suffix rules and word lists. Decision 1 removes them.
2. **Font by shape**: graph labels (`labelsInWords` → `readsAsProse`), kit kind
   lines (`entityKindLine`), kit `IdentifierText` (`identifierParts`), host
   `ChipText`. Decision 3 removes them.
3. **Field-name humanising**: graph and database `fieldWords`, host `humanize`
   (twice).
4. **`codeIn` and `readsAsProse`** in the public SDK: the `code-font` check's
   rule and a renderer's font rule at once.
5. **Break points by shape** (kit `textBreaks` and friends, database
   `subsegments`): allowed, but in two places; decision 2 makes them one.

## Remove

Line numbers are at `884f754`.

### Built-in renderers

| Where                                                          | Symbol                                 | What it infers from the text                                                              | What it changes                                                                         | Replacement: who declares, and the undeclared default                                                            | Decision  |
| -------------------------------------------------------------- | -------------------------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | --------- |
| `packages/renderers/graph/src/label-font.ts:13`                | `labelsInWords` (calls `readsAsProse`) | A label is prose when it has enough plain words, a function word and sentence shape       | Font of every graph card label: sans or monospace                                       | The extraction declares `labelFormat`/`labelParts`; the vocabulary's kind gives a default. Undeclared: code font | 3         |
| `packages/renderers/graph/src/facts/changes.ts:13`             | `fieldWords`                           | camelCase, acronym runs, `_` and `-` mark word boundaries                                 | Casing and wording of every changed data field's name (`testTokens` → `test tokens`)    | Key as written, in the code font (#827). Later: vocabulary field display names                                   | 1         |
| `packages/renderers/graph/src/facts/changes.ts:36`             | `large` in `cardChanges`               | Text of digits is a number                                                                | Formatting: `12345` → `12K` even when the value is a string such as a postcode or an ID | Decide from the value's JSON type (`typeof value === 'number'`), not its formatted text. Strings stay as written | Principle |
| `packages/renderers/database/src/field-lines.ts:24`            | `fieldWords`                           | camelCase, `_` and `-` mark word boundaries                                               | Casing and wording of changed field lines (`primaryKey` → `Primary key changed`)        | Key as written, in the code font; later vocabulary field display names                                           | 1         |
| `packages/renderers/code-statistics/src/summary.ts:90`         | `unitNoun`                             | One to three letters is a symbol (`ms`); anything else is a word with an English singular | Summary wording (`1 method`)                                                            | The definition declares the unit's `noun`. Undeclared: the unit as written for both counts                       | 1         |
| `packages/renderers/dependency-injection/src/facts.ts:7`       | `pluralOf`                             | English plural by suffix (`-y`, `-s`, `-ch`…)                                             | Summary wording (`services renamed`)                                                    | The renderer's own fixed nouns (its kinds are closed: `service`, `implementation`)                               | 1         |
| `packages/renderers/dependency-injection/src/diff-model.ts:23` | `capitalize = sentenceCase`            | See `sentenceCase` below                                                                  | Casing of row text                                                                      | Renderer-authored words are written capitalised; data is shown as written                                        | 1         |

### Renderer kit

| Where                                                                            | Symbol                                                 | What it infers from the text                                                                                                   | What it changes                                                                                                                                                                                              | Replacement: who declares, and the undeclared default                                                                     | Decision |
| -------------------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- | -------- |
| `packages/renderers/kit/src/card-text.ts:35`                                     | `entityKindLine`                                       | A kind of lowercase words joined by `-`, `_` or a space is a category; anything else (dots, slashes, capitals, digits) is code | A card's kind line: sentence case in sans, or verbatim in monospace (kit graph canvas `canvas.tsx:129`, `card-lines.tsx:75`, `cards.tsx:51`; graph `architecture/view.tsx:121`, `dependencies/view.tsx:119`) | The vocabulary or definition declares the kind's label (`noun`). Undeclared: the kind as written, in the code font        | 1, 3     |
| `packages/renderers/kit/src/identifiers.ts:16`, `:44`; `react/identifiers.tsx:7` | `isCode`, `identifierParts`, `IdentifierText` (public) | Dotted names, snake_case, calls, paths and `GET /path` inside a label are code                                                 | Font of runs inside a label                                                                                                                                                                                  | The producer marks code runs (backticks, as `Prose` reads them, or `labelParts`). Undeclared: the whole label in one font | 3        |
| `packages/renderers/kit/src/counts.ts:9`                                         | `pluralKind` (public)                                  | English plural by suffix                                                                                                       | Wording: database `facts.ts:100`, `:119`                                                                                                                                                                     | Declared nouns. Undeclared: the kind as written                                                                           | 1        |

### Renderer SDK, `presentation` entry

| Where                                                                                                              | Symbol                  | What it infers from the text                                                                                                                                     | What it changes                                                                                                                                                                                                                                                                                                                                                                                                         | Replacement: who declares, and the undeclared default                                                                                | Decision |
| ------------------------------------------------------------------------------------------------------------------ | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | -------- |
| `packages/renderers/sdk/src/kind-nouns.ts:89` (with `kindWords` `:73`, `pluralWord` `:52`, `adjectivalKind` `:42`) | `humanizeKind` (public) | Word boundaries from casing and separators; plural or singular by suffix; adjectives by a word list and `-ed`/`-able` endings; prepositions and phrases by lists | Wording and casing of every kind noun a renderer doesn't supply: kit `summary.ts:80`, `mass-fold/groups.ts:143`, `scope-parts.ts:47`, `react/graph-canvas/block-tray.tsx:19`; SDK `summary.ts:119`; code-statistics `renderer.tsx:43`, `:130`, `:181`, `summary.ts:91`; host core `projection/filtering.ts:189` (the filter menu's kind nouns, re-exported from `index.ts:260`); Inspector `plural.ts:4` (`pluralWord`) | The definition's `noun` (already in the definition schema) or a vocabulary kind's noun. Undeclared: the kind as written, uninflected | 1        |
| `packages/renderers/sdk/src/kind-nouns.ts:67` (list at `:61`)                                                      | `sentenceCase` (public) | Text whose first word is `npm`, `pnpm`, `npx`, `kubectl` or `systemd` stays lowercase; anything else is capitalised                                              | Casing: kit `card-text.ts:37`, code-statistics `table.tsx:32`, `:82`, `renderer.tsx:130`, dependency-injection `diff-model.ts:23`                                                                                                                                                                                                                                                                                       | Renderer-authored words are written in sentence case; declared and undeclared data is shown as written                               | 1        |
| `packages/renderers/sdk/src/presentation.ts:89`, `:128`                                                            | `genericKinds`          | A relationship kind spelled `relationship`, `relation`, `edge`, `link` or `reference` says nothing                                                               | Wording: such a kind is left out of a relationship's name                                                                                                                                                                                                                                                                                                                                                               | Always show the kind, or a vocabulary flag says a kind is generic                                                                    | 1        |

### Host, Inspector and CLI

| Where                                                                                     | Symbol                                | What it infers from the text                                                    | What it changes                                                                    | Replacement: who declares, and the undeclared default                                                                                       | Decision  |
| ----------------------------------------------------------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `packages/host/core/src/details/change.ts:34`                                             | `humanize`                            | `-` and `_` are spaces; first letter capitalised                                | Change tags in the details panel (`scope-broadened` → `Scope broadened`)           | Comparators declare a label beside each interpretation name. Undeclared: the name as written                                                | Principle |
| `packages/host/core/src/settings/renderer-options.ts:9`                                   | `humanize`                            | `-`, `_` and `.` are spaces                                                     | A renderer option group's submenu label when it declares none                      | The control declaration's group `label`. Undeclared: the group ID as written                                                                | Principle |
| `packages/host/core/src/stage/chip-text.tsx:6`, `:59`                                     | `hash`, `ChipText`                    | Seven or more lowercase hex digits are a commit                                 | Font of a revision chip's detail: monospace or the text face                       | The host built the label (`formatRevisionLabel`), so it passes the detail's kind (commit or subject) with it                                | 3         |
| `packages/host/inspector/src/app/page.tsx:24` (with `nestedPath` `:40`, `fileName` `:50`) | `mentionsPath`, `shownCatalogFailure` | A failure message that looks like it contains a path or a file name             | Wording: the viewer replaces the whole failure with "the server didn't serve them" | The server returns a structured failure (a reason code and whether it may be shown). Undeclared: the generic wording, always, in the viewer | Principle |
| `packages/cli/src/scaffold/mod.rs:194` (list at `:188`)                                   | `title_for`                           | A definition's default title from its ID, upper-casing words on an acronym list | The title `projections init` writes into a new definition                          | The ID as written, which its author then edits                                                                                              | 1         |

## Layout: one shared rule

Allowed by decision 2. Today the rule lives in two places, and the follow-up
makes it one named kit rule that renderers call and the check reads.

| Where                                                                                                                                                 | Symbol                                                                                               | What it does                                                                                    | Follow-up                                  |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `packages/renderers/kit/src/wrap.ts:145`, `:169`, `:191`, `:211`; `cut.ts:11`; `react/breakable.tsx:128`; `separator-runs.ts`; `diff-card/metrics.ts` | `startsCamelWord`, `textBreaks`, `textSegments`, `wrapText`, `cutAtBreak`, `breakable`, `joinedRuns` | Break opportunities after `, . _ / - :`, before a camelCase hump or a bracket opening arguments | The one rule, named and documented as such |
| `packages/renderers/database/src/wrap.ts:39`                                                                                                          | `subsegments`                                                                                        | Its own break points at case and letter–digit changes                                           | Call the kit rule instead                  |
| `packages/renderers/testing/src/measure/text-breaks.ts:39`–`:47`                                                                                      | the `text-breaks` check                                                                              | Re-implements the rule to fail a break inside a word                                            | Read the kit's rule rather than restate it |

## Check only

These change no rendered pixel, but decide what a check reports. Decision 5
keeps them: they are lint only. The last column says what would replace each if
that ever changed.

| Where                                                                                                                                          | Symbol                                                     | What it infers from the text                                                                                                   | What it changes                        | If removed                                                                                                                            |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/renderers/sdk/src/presentation/code-text.ts:89`, `:112`; used by `packages/renderers/testing/src/measure/craft/fonts.ts:114`, `:118` | `codeIn`, `readsAsProse` (public SDK exports at `884f754`) | Flags, versions, handlers, paths, identifiers and expressions are code; four or more plain words with sentence shape are prose | The `code-font` craft check's warnings | Kept (decision 5). `codeIn` moved to the testing package in #894; `readsAsProse` follows once graph labels are declared (follow-up 2) |
| `packages/renderers/kit/src/react/fold.tsx:151`                                                                                                | `warnUnchangedNoun`                                        | A noun starting with "unchanged"                                                                                               | A console warning for renderer authors | Drop the warning                                                                                                                      |
| `packages/cli/src/check/churn.rs:53`, `:73` (word lists at `:14`, `:31`)                                                                       | `words`, `churn`                                           | Splits a data key on camelCase and separators and matches its words against tally and position lists                           | `projections check`'s churn findings   | Rely on declared `volatile` fields; no finding for undeclared ones                                                                    |

## Borderline

Not removed by the decisions above. Listed so they aren't mistaken for
heuristics or forgotten.

| Where                                                                                                                                                                        | Symbol                                           | What it does                                                                                                                                                                                                                                                                                | Why borderline                                                                                                                                           |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/host/core/src/revision-label.ts:14`, `:24`                                                                                                                         | `parseRevisionLabel`                             | Splits a label on `·` and treats a last part ending in "ago" as its age; strips quotes                                                                                                                                                                                                      | Parses the host's own `formatRevisionLabel` output, but would misread arbitrary input. Passing the parts through (as the `ChipText` fix does) removes it |
| `packages/host/inspector/src/app/revisions.ts:116`, `:117`; `packages/renderers/graph/src/dependencies/view.tsx:174`; `packages/renderers/github-actions/src/model.ts:191`   | `refName`, `symbolic`, `shortCommit`, `shortRef` | A 40 (or 64) hex digit value is a commit and is shortened                                                                                                                                                                                                                                   | A full object name is unambiguous in practice, but it is still inferred; the declared field (`commit`) could say so                                      |
| `packages/renderers/github-actions/src/model.ts:83`                                                                                                                          | `word`                                           | Quotes a value containing `{`, `}`, `"`, `·` or whitespace                                                                                                                                                                                                                                  | Escaping for unambiguity, not a guess at meaning                                                                                                         |
| `packages/renderers/sdk/src/languages.ts:47`; `packages/renderers/kit/src/palette.ts:47`                                                                                     | `languageOfPath`, `fileCategory`                 | A path's language (and colour) from Linguist's file-name and extension tables                                                                                                                                                                                                               | The value is declared as a path; this parses it against a published table                                                                                |
| `packages/renderers/kit/src/react/absent.tsx:39`; `packages/renderers/runtime-policy/src/row.tsx:45`; `packages/renderers/database/src/change-lines.ts:128`, `table.tsx:240` | first-letter casing                              | Capitalises or lowercases the first letter of a phrase                                                                                                                                                                                                                                      | Fixed casing of renderer-composed text, whose first word can be data or a declared noun                                                                  |
| `packages/cli/src/view/surface/page.rs:225`                                                                                                                                  | `generated_line`                                 | Lowercases a generated field's declared `words`                                                                                                                                                                                                                                             | Casing of a declared value                                                                                                                               |
| `packages/renderers/kit` `Prose`                                                                                                                                             | backtick spans                                   | Backticked runs are code                                                                                                                                                                                                                                                                    | Explicit markup the producer wrote: a declaration, not a guess                                                                                           |
| `packages/renderers/api/src/signature-view.tsx:130`, `:147`                                                                                                                  | `proseFields`, `fieldIsCode`                     | Sets a changed `data` field's values in the UI font when the field's own name (its path's last segment) is one of the api extraction's prose fields (`description`, `summary`, `title`, `reason`, `deprecated`, `notes`, `comment`, `documentation`, `docs`, `tags`), else in the code font | Decision 4: a declaration, not a heuristic. It keys on field names in the schema the renderer reads, never on the text of a value                        |

## Open pull requests that add heuristics

- #815 adds `readsAsWords` to `graph/src/label-font.ts`: short names in words
  set in sans, by capitalisation and word shape. Decision 3 rules it out;
  declared `labelFormat` replaces it.
- #827, as described when this audit was written, keeps `fieldWords` for
  "identifier-shaped" names. Decision 1 and the principle point to the key as
  written, in the code font.

## Documentation that teaches heuristics

- `docs/guides/renderer-kit.md` ("Identifiers and prose") recommended
  `IdentifierText` / `identifierParts` (reworded in #894).
- `docs/guides/renderer-kit-type.md` describes the `code-font` rule.
- `docs/agents/create-projection.md` (and the `projections` skill generated from
  it) lists what `code-font` treats as code.
- `packages/renderers/graph/README.md` documents the graph label font rule.
- `packages/renderers/testing/README.md` names `codeIn` and `readsAsProse` as
  the rule.
- The SDK and kit reference pages document `humanizeKind`, `sentenceCase`,
  `pluralKind` and `IdentifierText`; they go with the exports.

## Follow-up pull requests

Each is separate. Those that change pictures are held for the owner with
before-and-after sheets.

1. **Kind nouns** (decision 1, visual). Remove `humanizeKind`, `kindWords`,
   `pluralWord`, `adjectivalKind`, `sentenceCase` and `genericKinds` from the
   SDK and `pluralKind` from the kit. Their callers (renderers, the host's
   filter menu, the Inspector's `plural`) use the declared `noun`, else the kind
   as written; `entityKindLine`, code-statistics `unitNoun` and the
   dependency-injection renderer's `pluralOf` and `capitalize` follow. The CLI's
   `title_for` writes the ID as written.
2. **Declared label fonts** (decision 3, visual). Graph `labelsInWords` gives
   way to `labelFormat`/`labelParts` (in progress in another pull request),
   `entityKindLine` sets an undeclared kind in the code font, and
   `IdentifierText`/`identifierParts` are removed. Then `readsAsProse` leaves
   the SDK into the testing package, which the `code-font` check keeps (decision
   5).
3. **Revision chips** (decision 3, visual). `formatRevisionLabel`'s callers pass
   the detail's kind, so `ChipText` and `parseRevisionLabel` stop reading the
   text.
4. **Field names** (decision 1 and the principle, visual). Graph `fieldWords`
   (#827) and database `fieldWords` show the key as written in the code font;
   host `humanize` takes declared labels (comparator interpretations, control
   groups) and otherwise shows the name as written.
5. **Numbers by type** (visual). Graph `cardChanges` compacts numbers by the
   value's JSON type, not its text.
6. **Catalog failures**. The server tells the Inspector whether a failure may be
   shown, so `mentionsPath` goes.
7. **One break rule** (decision 2, visual for the database renderer). The
   database renderer's `subsegments` calls the kit's rule, and the `text-breaks`
   check reads it rather than restating it.

## Ruled out

- Extractors and the Engine parse source and configuration (`explore/dotnet.rs`
  word splitting, `explore/jpa` naming strategies): their job.
- Measured-width wrapping and ellipsis (`cutText`, `greedyWrap`, `balancedWrap`,
  `table-controls.ts` `shorten`): geometry.
- Word diffs (`word-diff.ts`, kit `prose-diff.ts`): tokenize to compare, not to
  classify.
- `dependency-injection/src/composition.ts` `lifetimeOf`, `scopeOf`: normalise
  declared enum values; `conventionalName` mirrors the container's naming rule.
- `api/src/section-count.ts:29`,
  `dependency-injection/src/registrations.ts:180`,
  `graph/src/infrastructure/facts.ts:35`: the renderer's own words.
- `graph/src/dependencies/versions.ts`: compares declared versions.
- Protocol and manifest validation patterns in the SDK, style lint, Vite plugin.
- The renderer checks that look for status words (`checks/comparison/status.ts`,
  `measure/pane-marks.ts`): they look for the fixed vocabulary the renderer must
  show, not classify text.
- MCP and integrations: their output is labels, IDs and statuses as supplied,
  with no shape-based wording.

## Replacements, by layer

| Layer                        | Declares                                                                                          | Replaces                                                    |
| ---------------------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Extraction schema            | A label's format (`labelFormat`) and its code runs (`labelParts`)                                 | `labelsInWords`, `identifierParts`, `entityKindLine`'s font |
| Vocabulary                   | A kind's noun and label; a field's display name and format; a relationship kind that says nothing | `humanizeKind`, `pluralKind`, `fieldWords`, `genericKinds`  |
| Definition                   | A kind's `noun` (exists), a unit's noun                                                           | `unitNoun`, `pluralOf`                                      |
| Comparator metadata          | A label beside each interpretation                                                                | host `details/change.ts` `humanize`                         |
| Renderer control declaration | A group `label` (exists)                                                                          | host `renderer-options.ts` `humanize`                       |
| Host                         | The revision detail's kind; the server's failure reason                                           | `ChipText`, `mentionsPath`                                  |
| Kit                          | One break rule (layout)                                                                           | database `subsegments`, the `text-breaks` check's copy      |
| Fixed default                | Undeclared text is shown as written, uninflected, in one documented font                          | —                                                           |
