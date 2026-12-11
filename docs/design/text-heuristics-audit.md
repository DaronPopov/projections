# Text heuristics audit

A _text heuristic_ guesses what a piece of display text is from its shape
(casing, separators, word counts, word lists, character classes, suffixes) and
then changes how it is drawn or worded: its font, casing, wording, where it is
cut, how it is grouped or coloured. This audit lists every one in the
repository as of `884f754`, so they can be replaced by declarations.

The principle: extractors, vocabularies and definitions declare meaning,
renderers apply it, and an undeclared value gets a fixed, documented default,
never a guess.

Out of scope:

- Parsing source code or configuration in extractors and the Engine. That is
  their job.
- Fitting text to measured width (wrapping, truncation, ellipsis). That is
  geometry. Choosing _where_ to cut from what the text looks like (after a dot,
  before a camelCase hump) is in scope.
- Comparing, sorting or validating IDs as opaque strings, and choosing
  presentation from a declared field (`entity.kind`, a column's `font`, a
  definition's `noun`).
- Pluralising a count with nouns the code itself or a declaration supplies.

## Summary

| Area                          | Rendering | Check only | Borderline |
| ----------------------------- | --------: | ---------: | ---------: |
| Built-in renderers            |         8 |          0 |          4 |
| Renderer kit                  |         4 |          1 |          3 |
| Renderer SDK (`presentation`) |         2 |          1 |          2 |
| Renderer testing              |         0 |          1 |          0 |
| Host and Inspector            |         4 |          0 |          2 |
| CLI and MCP                   |         0 |          1 |          2 |
| **Total**                     |    **18** |      **4** |     **13** |

The largest, in reach and in how much they decide:

1. **Kind nouns** (SDK `humanizeKind`, `kindWords`, `pluralWord`,
   `adjectivalKind`, `sentenceCase`): every summary, fold, scope and legend
   that names a kind the renderer gave no noun for is worded by English
   suffix rules and word lists.
2. **Break points by shape** (kit `textBreaks`, `wrapText`, `cutAtBreak`,
   `breakable`; database `subsegments`): every wrapped or cut value breaks after
   `, . _ / - :` and before camelCase humps, whatever it is, and the
   `text-breaks` check holds renderers to it.
3. **Font by shape**: graph labels (`labelsInWords` → `readsAsProse`), kit kind
   lines (`entityKindLine`), kit `IdentifierText` (`identifierParts`), api
   `fieldIsCode`, host `ChipText`.
4. **Field-name humanising**: graph and database `fieldWords`, host
   `humanize` (twice).
5. **`codeIn` and `readsAsProse`** in the public SDK, the `code-font` check's
   rule and a renderer's font rule at once.

## Rendering

Line numbers are at `884f754`.

### Built-in renderers

| Where                                                          | Symbol                                 | What it infers from the text                                                               | What it changes                                                                         | Replacement: who declares, and the undeclared default                                                              |
| -------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `packages/renderers/graph/src/label-font.ts:13`                | `labelsInWords` (calls `readsAsProse`) | A label is prose when it has enough plain words, a function word and sentence shape        | Font of every graph card label: sans or monospace                                       | The extraction declares `labelFormat`/`labelParts`; the vocabulary's kind gives a default. Undeclared: code font   |
| `packages/renderers/graph/src/facts/changes.ts:13`             | `fieldWords`                           | camelCase, acronym runs, `_` and `-` mark word boundaries                                  | Casing and wording of every changed data field's name (`testTokens` → `test tokens`)    | Key as written, in the code font (#827). Later: vocabulary field display names                                     |
| `packages/renderers/graph/src/facts/changes.ts:36`             | `large` in `cardChanges`               | Text of digits is a number                                                                 | Formatting: `12345` → `12K` even when the value is a string such as a postcode or an ID | Decide from the value's JSON type (`typeof value === 'number'`), not its formatted text. Strings stay as written   |
| `packages/renderers/database/src/field-lines.ts:24`            | `fieldWords`                           | camelCase, `_` and `-` mark word boundaries                                                | Casing and wording of changed field lines (`primaryKey` → `Primary key changed`)        | Key as written, in the code font; later vocabulary field display names                                             |
| `packages/renderers/api/src/signature-view.tsx:130`, `:147`    | `proseFields`, `fieldIsCode`           | A field whose last path segment is `description`, `summary`, `title`, `notes`… holds words | Font of a changed field's values                                                        | The extraction declares a field's format (a vocabulary field `format: prose`). Undeclared: code font               |
| `packages/renderers/code-statistics/src/summary.ts:90`         | `unitNoun`                             | One to three letters is a symbol (`ms`); anything else is a word with an English singular  | Summary wording (`1 method`)                                                            | The definition declares the unit's `noun`. Undeclared: the unit as written for both counts                         |
| `packages/renderers/dependency-injection/src/facts.ts:7`       | `pluralOf`                             | English plural by suffix (`-y`, `-s`, `-ch`…)                                              | Summary wording (`services renamed`)                                                    | Nouns from the vocabulary or the renderer's own fixed table (the DI kinds are closed: `service`, `implementation`) |
| `packages/renderers/dependency-injection/src/diff-model.ts:23` | `capitalize = sentenceCase`            | See `sentenceCase` below                                                                   | Casing of row text                                                                      | Renderer-authored words are written capitalised; data is shown as written                                          |

### Renderer kit

| Where                                                                                                                                                 | Symbol                                                                                 | What it infers from the text                                                                                                   | What it changes                                                     | Replacement: who declares, and the undeclared default                                                                                                   |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/renderers/kit/src/card-text.ts:35`                                                                                                          | `entityKindLine`                                                                       | A kind of lowercase words joined by `-`, `_` or a space is a category; anything else (dots, slashes, capitals, digits) is code | A card's kind line: sentence case in sans, or verbatim in monospace | The vocabulary or definition declares the kind's label (`noun`). Undeclared: the kind as written, in the code font                                      |
| `packages/renderers/kit/src/identifiers.ts:16`, `:44`; `react/identifiers.tsx:7`                                                                      | `isCode`, `identifierParts`, `IdentifierText` (public)                                 | Dotted names, snake_case, calls, paths and `GET /path` inside a label are code                                                 | Font of runs inside a label                                         | The producer marks code runs (backticks, as `Prose` reads them, or `labelParts`). Undeclared: the whole label in one font, the code font                |
| `packages/renderers/kit/src/counts.ts:9`                                                                                                              | `pluralKind` (public)                                                                  | English plural by suffix                                                                                                       | Wording                                                             | Declared nouns. Undeclared: the kind as written                                                                                                         |
| `packages/renderers/kit/src/wrap.ts:145`, `:169`, `:191`, `:211`; `cut.ts:11`; `react/breakable.tsx:128`; `separator-runs.ts`; `diff-card/metrics.ts` | `startsCamelWord`, `textBreaks`, `textSegments`, `wrapText`, `cutAtBreak`, `breakable` | A capital after a lowercase letter starts a word; a separator ends a segment                                                   | Where every wrapped or cut value breaks, prose included             | Shape-aware breaks only for text declared as code (`font="code"`, a code column, a code label part). Other text: the platform's line breaking (UAX #14) |

### Renderer SDK, `presentation` entry

| Where                                                                                                              | Symbol                  | What it infers from the text                                                                                                                                     | What it changes                                                                                                                                                                                                                                                        | Replacement: who declares, and the undeclared default                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------ | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/renderers/sdk/src/kind-nouns.ts:89` (with `kindWords` `:73`, `pluralWord` `:52`, `adjectivalKind` `:42`) | `humanizeKind` (public) | Word boundaries from casing and separators; plural or singular by suffix; adjectives by a word list and `-ed`/`-able` endings; prepositions and phrases by lists | Wording and casing of every kind noun a renderer doesn't supply: kit `summary.ts:80`, `mass-fold/groups.ts:143`, `scope-parts.ts:47`, `react/graph-canvas/block-tray.tsx:19`; SDK `summary.ts:119`; code-statistics `renderer.tsx:43`, `:130`, `:181`, `summary.ts:91` | The definition's `noun` (already in the definition schema) or a vocabulary kind's noun. Undeclared: the kind as written, in the code font, counted without inflection (`3 × service`, exact form for the owner to choose) |
| `packages/renderers/sdk/src/kind-nouns.ts:67` (list at `:61`)                                                      | `sentenceCase` (public) | Text whose first word is `npm`, `pnpm`, `npx`, `kubectl` or `systemd` stays lowercase; anything else is capitalised                                              | Casing: kit `card-text.ts:37`, code-statistics `table.tsx:32`, `:82`, `renderer.tsx:130`, dependency-injection `diff-model.ts:23`                                                                                                                                      | Renderer-authored words are written in sentence case; a declared label is shown as written. Undeclared data: as written                                                                                                   |

### Host and Inspector

| Where                                                                                     | Symbol                                | What it infers from the text                                        | What it changes                                                                    | Replacement: who declares, and the undeclared default                                                                                       |
| ----------------------------------------------------------------------------------------- | ------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/host/core/src/details/change.ts:34`                                             | `humanize`                            | `-` and `_` are spaces; first letter capitalised                    | Change tags in the details panel (`scope-broadened` → `Scope broadened`)           | Comparators declare a label beside each interpretation name. Undeclared: the name as written, in the code font                              |
| `packages/host/core/src/settings/renderer-options.ts:9`                                   | `humanize`                            | `-`, `_` and `.` are spaces                                         | A renderer option group's submenu label when it declares none                      | The control declaration's group `label`. Undeclared: the group ID as written                                                                |
| `packages/host/core/src/stage/chip-text.tsx:6`, `:59`                                     | `hash`, `ChipText`                    | Seven or more lowercase hex digits are a commit                     | Font of a revision chip's detail: monospace or the text face                       | `formatRevisionLabel`'s caller passes the detail's kind (commit or subject). Undeclared: the text face                                      |
| `packages/host/inspector/src/app/page.tsx:24` (with `nestedPath` `:40`, `fileName` `:50`) | `mentionsPath`, `shownCatalogFailure` | A failure message that looks like it contains a path or a file name | Wording: the viewer replaces the whole failure with "the server didn't serve them" | The server returns a structured failure (a reason code and whether it may be shown). Undeclared: the generic wording, always, in the viewer |

## Check only

These change no rendered pixel, but decide what a check reports.

| Where                                                                                                                                          | Symbol                                        | What it infers from the text                                                                                                   | What it changes                        | Replacement                                                                                                                           |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/renderers/sdk/src/presentation/code-text.ts:89`, `:112`; used by `packages/renderers/testing/src/measure/craft/fonts.ts:114`, `:118` | `codeIn`, `readsAsProse` (public SDK exports) | Flags, versions, handlers, paths, identifiers and expressions are code; four or more plain words with sentence shape are prose | The `code-font` craft check's warnings | Owner's question in the pull request. If it stays, it lives in the testing package only                                               |
| `packages/renderers/testing/src/measure/text-breaks.ts:39`–`:47`                                                                               | the `text-breaks` check                       | The same break rule as `textBreaks` (camelCase humps, separators)                                                              | Fails a break inside a "word"          | Follows `textBreaks`: if breaks become declared, the check applies the rule only to code-declared text                                |
| `packages/renderers/kit/src/react/fold.tsx:151`                                                                                                | `warnUnchangedNoun`                           | A noun starting with "unchanged"                                                                                               | A console warning for renderer authors | Keep or drop with the owner's answer on checks; harmless                                                                              |
| `packages/cli/src/check/churn.rs:53`, `:73` (lists at `:14`, `:31`)                                                                            | `words`, `churn`                              | Splits a data key on camelCase and separators and matches the words against tally and position lists                           | `projections check`'s churn findings   | Vocabulary fields declare volatility (`volatile` declarations already exist). Undeclared: no finding, or the owner keeps it as a lint |

## Borderline

| Where                                                                                                                                                                        | Symbol                                           | What it does                                                                           | Why borderline                                                                                                                   |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `packages/host/core/src/revision-label.ts:14`, `:24`                                                                                                                         | `parseRevisionLabel`                             | Splits a label on `·` and treats a last part ending in "ago" as its age; strips quotes | Parses the host's own `formatRevisionLabel` output, but would misread arbitrary input. Passing the parts through would remove it |
| `packages/host/inspector/src/app/revisions.ts:116`, `:117`; `packages/renderers/graph/src/dependencies/view.tsx:174`; `packages/renderers/github-actions/src/model.ts:191`   | `refName`, `symbolic`, `shortCommit`, `shortRef` | A 40 (or 64) hex digit value is a commit and is shortened                              | A full object name is unambiguous in practice, but it is still inferred; the declared field (`commit`) could say so              |
| `packages/renderers/github-actions/src/model.ts:83`                                                                                                                          | `word`                                           | Quotes a value containing `{`, `}`, `"`, `·` or whitespace                             | Escaping for unambiguity, not a guess at meaning                                                                                 |
| `packages/renderers/sdk/src/presentation.ts:89`, `:128`                                                                                                                      | `genericKinds`                                   | Leaves out a relationship kind named `relationship`, `edge`, `link`…                   | A lookup on a declared kind, but by its spelling; a vocabulary flag would say it                                                 |
| `packages/renderers/sdk/src/languages.ts:47`; `packages/renderers/kit/src/palette.ts:47`                                                                                     | `languageOfPath`, `fileCategory`                 | A path's language (and colour) from Linguist's file-name and extension tables          | The value is declared as a path; this parses it against a published table                                                        |
| `packages/renderers/kit/src/react/absent.tsx:39`; `packages/renderers/runtime-policy/src/row.tsx:45`; `packages/renderers/database/src/change-lines.ts:128`, `table.tsx:240` | first-letter casing                              | Capitalises or lowercases the first letter of a phrase                                 | Fixed casing of renderer-composed text, whose first word can be data or a declared noun                                          |
| `packages/cli/src/view/surface/page.rs:225`                                                                                                                                  | `generated_line`                                 | Lowercases a generated field's declared `words`                                        | Casing of a declared value                                                                                                       |
| `packages/cli/src/scaffold/mod.rs:194` (list at `:188`)                                                                                                                      | `title_for`                                      | A definition's default title from its ID, with an acronym list                         | Authoring time: the result is written into the definition, where its author owns it                                              |
| `packages/renderers/kit` `Prose`                                                                                                                                             | backtick spans                                   | Backticked runs are code                                                               | Explicit markup the producer wrote: a declaration, not a guess. Listed so it isn't mistaken for one                              |

## Open pull requests that add heuristics

- #815 adds `readsAsWords` to `graph/src/label-font.ts`: short names in words
  set in sans, by capitalisation and word shape. Superseded by declared
  `labelFormat`.
- #827, as described when this audit was written, keeps `fieldWords` for
  "identifier-shaped" names. The intended direction is the key as written, in
  the code font.

## Documentation that teaches heuristics

- `docs/guides/renderer-kit.md` ("Identifiers and prose") recommends
  `IdentifierText` / `identifierParts`.
- `docs/guides/renderer-kit-type.md` describes the `code-font` rule.
- `docs/agents/create-projection.md` (and the `projections` skill generated
  from it) lists what `code-font` treats as code.
- `packages/renderers/graph/README.md` documents the graph label font rule.
- `packages/renderers/testing/README.md` names `codeIn` and `readsAsProse` as
  the rule.

## Ruled out

- Extractors and the Engine parse source and configuration (`explore/dotnet.rs`
  word splitting, `explore/jpa` naming strategies): their job.
- Measured-width wrapping and ellipsis (`cutText`, `greedyWrap`,
  `balancedWrap`, `table-controls.ts` `shorten`): geometry.
- Word diffs (`word-diff.ts`, kit `prose-diff.ts`): tokenize to compare, not to
  classify.
- `dependency-injection/src/composition.ts` `lifetimeOf`, `scopeOf`: normalise
  declared enum values; `conventionalName` mirrors the container's naming rule.
- `api/src/section-count.ts:29`, `dependency-injection/src/registrations.ts:180`,
  `graph/src/infrastructure/facts.ts:35`: the renderer's own words.
- `graph/src/dependencies/versions.ts`: compares declared versions.
- Protocol and manifest validation patterns in the SDK, style lint, Vite plugin.
- The renderer checks that look for status words (`checks/comparison/status.ts`,
  `measure/pane-marks.ts`): they look for the fixed vocabulary the renderer must
  show, not classify text.
- MCP and integrations: their output is labels, IDs and statuses as supplied,
  with no shape-based wording.

## Replacements, by layer

| Layer                        | Declares                                                                                                                                     | Replaces                                                                  |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Extraction schema            | A label's format (`labelFormat`) and its code runs (`labelParts`)                                                                            | `labelsInWords`, `identifierParts`, `entityKindLine`'s font               |
| Vocabulary                   | A kind's noun and label; a field's display name and format; a relationship kind that says nothing                                            | `humanizeKind`, `pluralKind`, `fieldWords`, `fieldIsCode`, `genericKinds` |
| Definition                   | A kind's `noun` (exists), a unit's noun                                                                                                      | `unitNoun`, `pluralOf`                                                    |
| Comparator metadata          | A label beside each interpretation                                                                                                           | host `details/change.ts` `humanize`                                       |
| Renderer control declaration | A group `label` (exists)                                                                                                                     | host `renderer-options.ts` `humanize`                                     |
| Host                         | The revision detail's kind; the server's failure reason                                                                                      | `ChipText`, `mentionsPath`                                                |
| Fixed default                | Undeclared text is shown as written; data in the code font; renderer-authored words in the UI font; platform line breaking for non-code text | —                                                                         |
