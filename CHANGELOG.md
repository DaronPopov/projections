# Changelog

What changed in each release of Projections. Unreleased changes live as fragments in [`changelog.d/`](changelog.d/README.md). A version's section is the body of its [GitHub release](https://github.com/githubnext/projections/releases), and its release candidates use it too ([release notes](docs/maintainers/releasing.md#release-notes)).

## v0.3.1

Projections 0.3.1 answers a round of downstream feedback: a faster `projections check` loop for renderer work, new kit pieces for quantitative and categorical renderers (chips, tones, a shared scale and order), dashes kept for removals only, and fixes from setting Projections up in real repositories. Read [Behaviour changes in 0.3.1](#behaviour-changes-in-031) and [For renderer authors in 0.3.1](#for-renderer-authors-in-031) before upgrading.

### Behaviour changes in 0.3.1

- **Only a renderer that honors the Changes scope opens on it** (#240). Hosts open a comparison on Changes, offer the scope switch and say what it hides ("3 unchanged setups hidden") only for a renderer that declares the new `changesScope` capability (with `filter`). A renderer that doesn't draws everything, so it now opens on All, as before 0.3.0, instead of claiming items are hidden that are on screen; the `presentation.changesOnly: false` workaround is no longer needed. Kit renderers that pass `MountOptions.scope` declare it; one that folds `RendererProps.scope` itself (`useFolds`, `DataTable`) declares `capabilities: {changesScope: true}`. Of the built-ins, graph, database, dependency-injection, file-packing, runtime-policy, api and text-diff declare it; agentic-workflows, gallery and code-statistics (whose charts draw every language) don't fold yet, and open on All. The controller's new `changesScope` says whether the scope is offered.
- **`runChecks` rejects a check ID it doesn't know** (#214). `@githubnext/projections/testing`'s `runChecks` (and `projections check --only`) fails naming the valid IDs, instead of running nothing for a misspelt one.
- **Dashes mean removed** (#238, #242, #256). The kit's graph compound boundary, the database view card and Changes-scope folds are dotted instead of dashed, and the SDK's `subtle` annotation badge has a muted fill instead of a dashed edge. Dependency-injection collection and runtime-resolution links draw plain lines, and the legend loses its "Resolved at runtime" entry. A new renderer check, `dashes-removed`, holds custom renderers to the same rule (see [For renderer authors in 0.3.1](#for-renderer-authors-in-031)).
- **`projections help agents create-projection` prints an overview** (#216). The full guide was 48 KB; it now prints the task, the parts of a projection and a table of sections. Name sections (`projections help agents create-projection extractor custom-renderer`) or pass `--all` for the whole guide.

### For renderer authors in 0.3.1

Upgrade `@githubnext/projections` to `https://github.com/githubnext/projections/releases/download/v0.3.1/githubnext-projections-0.3.1.tgz` together with the 0.3.1 CLI.

- **Renamed classes:** `ChangePills` is built on the new `Chip` (#223), so its markup uses `pk-chips`, `pk-chip` and `pk-chip-*` classes; `pk-change-pills`, `pk-change-pill-item`, `pk-pill-label` and `pk-pill-sign` are gone. Rules that targeted them need the new names. Its props are unchanged, plus `change: 'modified'`, drawn with `~`.
- **Default styles that changed:** dotted instead of dashed for the graph compound boundary and folds, and a filled `subtle` badge (#238); wrapped `pk-label`s are a whole number of pixels tall (#230).
- **New kit pieces:** `Chip` and `Chips` (#223); tones `quiet` and `flag` for domain meaning that isn't a change (#222); `useCategories` and `countFact`, and summary kinds that count their items by a key (#225, #226); `Group`'s `padded` option (#220).
- **A shared scale and order** (#228): `sharedScale`/`useSharedScale` and `sharedOrder`/`useSharedOrder` size and rank by both revisions, so a value has one size in the diff, either held pane and every step. Mark scaled elements with `scaleAttributes(name)` and ordered lists with `orderAttributes`; the `neutral-endpoints` check then allows exactly that difference from a one-revision presentation and stays strict everywhere else.
- **Declare `changesScope` to open on Changes** (#240): hosts open a comparison on the Changes scope, and say what it hides, only for a renderer declaring `capabilities: {changesScope: true}` with `filter`. The kit declares it for a renderer that passes `mountRenderer`'s `scope`; a renderer folding `props.scope` itself (`useFolds`, `DataTable`) declares it. Without it the host shows All and offers no scope switch.
- **New renderer check `dashes-removed`** (#256), run by default in `projections check` and `expectScenarioToPass`, and failing: an SVG stroke with dashes longer than 2px, or a dashed CSS border or outline (including on `::before`/`::after`), must be on or inside something marked removed (`data-change="removed"`) or drawn in the removed hue. Use dotted lines (dashes of 2px or less, or CSS `dotted`) for any other meaning; focus rings are exempt.
- **Faster checks while you work** (#214): `projections check --scenario <id>` checks only those renderer scenarios (only `scenarios.json` ones skip extraction), `--only <check>` runs only those checks, and a failure ends with the command that reruns just it. CI should keep running the full check.
- **`status-text` passes each held pane's `pane`** (#229), as hosts do, so `props.emphasis` emphasizes a held pane's own changes there too; a renderer can drop a `presentedEmphasis` workaround for side-by-side panes.
- [Renderer kit components](docs/guides/renderer-kit-components.md) gains a change-emphasis recipe and a Shared scale and order section (#217, #228).

### Highlights

- **A faster renderer loop** (#214): `projections check --scenario` and `--only`, with a rerun hint on each failure; the MCP and VS Code `check` tools take the same narrowing.
- **Kit chips, tones and shared scales** (#222, #223, #225, #226, #228), adopted by the runtime-policy and code-statistics renderers.
- **Setup fixes from real repositories**: Git inside the Copilot app, sweeps that fail when every extraction fails, workspaces with unnamed members, and the fixes below.

### Renderers

- `runtime-policy`: an Unchanged rows control folds what didn't change; chips use the kit's `Chip`; a changed value is a pair of padded, centred pills (#218, #224, #245).
- `dependency-injection`: lifetime marks are icons that count instances (#241); collection and runtime-resolution links draw plain lines (#242).
- `file-packing`: the root holding everything is the stage, not a selectable item: a click on empty space clears the selection, and keyboard focus starts on a top-level circle (#250).
- `code-statistics`: the donut gives way to the list rather than the stage, and on a phone the share list keeps its rows inside it (#227, #233).

### Authoring

- `explore` says why a proposal failed, proposes `typescript-public-api` per package, and marks what a proposal needs (#215).
- The agent guide's Custom renderer section starts with declaring `comparisonModes` and `capabilities`, and each built-in format lists the `data` fields the engine checks and which objects are closed (#216).
- `workspace-dependencies` accepts an unnamed member (`workspace:./<path>`) and a root that shares a member's name (`workspace-root`); every ID that worked before is unchanged (#239).
- The README's slogan is now "Review code changes (without reviewing code)" (#237).

### Fixes

- **Git works inside the GitHub Copilot app** (#243). Projections now passes `GIT_EXEC_PATH` and `GIT_TEMPLATE_DIR` to the Git it runs (and to a built-in extractor reading Git objects), so a Git bundled in an application finds its helpers. Before, in a partial (blobless) clone every lazy fetch failed with "git: 'remote-https' is not a git command", and so did every sweep cell. Custom extractors still don't receive them.
- **A sweep where every extraction failed fails** (#246). `explore --sweep` exited 0 and showed each projection as `ready` with signal `unknown`, leaving the failures in `cells[].stderr`. Now each ready row of `--json` carries a `failed` count, the text ends by counting the failed extractions and giving the first reason, and the command exits nonzero when every extraction failed.
- **A Git timeout names the command, and says when the clone is partial** (#244). `projections: git timed out after 30000 ms: ` ended in an empty colon; now it reads ``projections: `git cat-file --batch` timed out after 30000 ms``, and in a partial clone (`remote.*.partialclonefilter` set) adds that Git fetches each missing file from the remote as it reads it, and to download them first with `git backfill`. A failed process with no stderr no longer ends its message in a colon.
- **`explore` proposes `django-schema` only for a Django project** (#247). Any `models.py` proposed it; now the project also needs a `manage.py`, or a `pyproject.toml`, `setup.py`, `setup.cfg`, `Pipfile` or `requirements` text file that names Django.
- **A proposed or adopted `go-public-api` works as written** (#248). `explore` and `adopt` wrote it without `execution.environment: ["HOME"]`, so it failed with "Cannot determine the Go module cache". Built-in descriptors gain `template_execution`, which `go-public-api` uses to grant `HOME` (and Windows' `USERPROFILE`, `APPDATA` and `LOCALAPPDATA`); `init` on an existing definition adds the grants to its own `execution`. And when `go.mod` needs a newer Go than the one that ran (`GOTOOLCHAIN=local`), the error names the version to install, or says to grant `GOTOOLCHAIN=auto`.
- **A whole-repository proposal skips generated files beside hand-written ones** (#249). `explore` listed each vendored or generated file beside hand-written ones in `inputs.exclude` and kept the first 32, so `repository-map` and `code-statistics` proposals in a repository with 59 generated workflows still mapped 27 of them. Such files now collapse into one glob when they share a name prefix or a suffix beyond the extension, and it matches none of the hand-written files beside them (`.github/workflows/__*.yml`, `src/*.gen.ts`). Files with nothing in common are still listed one by one, up to 32 exclusions.
- **An extractor command that can't start says so** (#252). A relative command Git ignores, such as `.venv/bin/python`, starts in the working tree but not from the definition's revision, where relative commands run. `check` blamed the extractor for reading files beside it; now it says the command could not start, and a comparison's failure says where relative commands run from and to start the extractor with a command on `PATH`. [Environments](docs/runner/environments.md#a-python-virtual-environment) documents the Python virtual environment pattern.
- **The api renderer doesn't repeat a container's label in a qualified name** (#253). Labels that spell their full path joined along `contains` read `specify.specify bundle.specify bundle add`; a label that starts with its container's label and a separator now replaces it, giving `specify bundle add`. `Response.headers` is unchanged.
- **`bookmark run` without `--trust` says so once** (#254). Bookmarks of a projection that runs repository code each failed with "Explicit --trust is required…", then "0 of 6 projections succeeded". When every failure needs trust, the command now prints one message naming the bookmarks, their projections and `--trust` (and the other bookmarks' results), and still exits nonzero; `--json` prints the batch as before.
- **Opening several canvases at once no longer damages their record** (#259). The Copilot canvas extension writes its record of opened instances one at a time and atomically, and treats an unreadable record as empty instead of failing every action. Run `projections canvas install --force` to pick it up.
- **A failed sweep cell says what the extractor said** (#260). In `explore --sweep --json` and the Inspector's Explore view, a failed cell's `error` is the extractor's own diagnostic (a traceback's last line, Node's `Error:` line), not only its exit status; it falls back to the exit message when the extractor said nothing.
- **`check` blames a concurrent write, not the extractor** (#261). When something else writes to the working tree while `check` reads it, the Scope and "Reads through repository.root" steps warn that this wasn't verified and to run `check` again, instead of saying the extractor reads outside its scope.

## v0.3.0

Projections 0.3.0 opens every comparison on what changed and what that change needs to be read, adds Swift API and Xcode built-ins, rebuilds the viewer's chrome around a one-row toolbar, and gives renderer authors a sortable `DataTable`, frames, labels and change marks in the kit, with new renderer checks that hold every renderer to them. Read [Behaviour changes in 0.3.0](#behaviour-changes-in-030) and [For renderer authors](#for-renderer-authors) before upgrading: some can turn a passing check red.

### Behaviour changes in 0.3.0

- **Comparisons open on the Changes scope** (#15, #36). Scope (Changes · All · Noise) is a new axis beside the mode: Changes shows each change with its context (a changed relationship's endpoints and the items that contain a changed item): the graph, database, dependency-injection, file-packing and runtime-policy renderers lay out only those, so the rest take no room, and lists fold the rest. A comparison without changes says so and offers Show all. A definition opts out with `presentation.changesOnly: false`.
- **Comparisons can carry `context`** (#36). A reviewed change may list the other items of each revision needed to read it (`context: {before, after, rules?}`), added to `comparison/v0` and validated by `validate-comparison`. Comparator files gain a `context` section of named rules and move to language revision 4. CLIs 0.2.0 and earlier reject saved comparisons that carry context, so upgrade every CLI that reads your saved comparisons or CI artifacts together.
- **`changed` means a reviewable change** (#103). Batch, sweep and artifact statuses now come from the engine's one review: a comparison with only expected variation is `unchanged` (0.2.0 said `changed`). Compared batch items gain a `review` field with the counts. Hosts still accept 0.2.0's `changed` label for such comparisons.
- **One rule for whether two extractions can be compared** (#101). Hosts and the Inspector now also refuse a pair with equal definition digests but different recorded definitions, as the CLI's loader already did. A difference only in `presentation` still compares.
- **`--ci` reports a workflow it can't read** (#91). A failure to read a candidate workflow file (authentication, rate limits, network) used to make `--ci` treat it as not a Projections workflow and quietly find no CI output; now it is an error naming the workflow and repository, or a note when an imported artifact is used instead. Only a 404 means the workflow isn't one.
- **`tetragon-policies` rejects a boolean that isn't `true` or `false`** (#92).

### For renderer authors

Upgrade `@githubnext/projections` to `https://github.com/githubnext/projections/releases/download/v0.3.0/githubnext-projections-0.3.0.tgz` together with the 0.3.0 CLI.

- **Removed:** `weightShares` and `WeightShare` from `/kit`, and `GraphCanvasProps.weight` from `/kit/react`: graph cards no longer draw a weight gauge along their top edge (#72). Use `accent` or `detail` to show a card's size instead.
- **New renderer checks** run by default in `projections check` and in `expectScenarioToPass` (`@githubnext/projections/testing`), and fail a renderer that doesn't meet them:
  - `nested-accents` (#50): change and accent colours never nest; an element that contains changed elements stays neutral. Mark such containers `pk-holds-changes` (or pass `holdsChanges` to `Group` and `EntityCard`); the kit's `nesting.css` already drains `data-change` items that hold other changes.
  - `frame-edges` (#185, #189): a rounded, edged box whose contents reach a corner must draw its edge over them. Use `Group` or the kit's `pk-frame` class, and don't draw into a kit frame's `::after` (recolouring it is fine).
  - `label-centring` (#190): a chip, bar or button's text is centred on its capitals. Put the text in `pk-label`.
  - `centred-pixels` (#192): an icon, pill or mark centred in a bar, chip or button sits at equal whole-pixel gaps. Use `pk-label` for labels and even-sized icons.
  - `link-routes` (#107): links marked `data-projections-route` go around the cards in their way; a renderer that can't marks the least-overlapping route `data-projections-route="crossing"`. Renderers that mark no routes skip it; `GraphCanvas` marks its own.
  - Checks also read what a box draws in its pseudo-elements, shadows and gradients (#188), so the palette and spacing checks can find colours and edges they missed before.
- **Default styles that changed:** `base.css` now includes the kit's change marks (`changes.css`: `data-change` and the new `data-change-hue` set `--pk-change-ink`, `--pk-change-strong`, `--pk-change-highlight`, `--pk-region-fill` and `--pk-region-edge`) and `nesting.css`, which draws any `data-change` or `data-status` element holding other changed elements neutral (#50, #193). `Group` draws its border over its contents (#185), and `Group` titles and meta and `RelationshipItem` text are `pk-label`s (#190). `StatusTab` joins its tag at the left (#55). No kit class or custom property was removed.
- **Protocol (additive):** renderers may declare a `context` capability to receive a change's `context` in `init`; hosts strip it for renderers that don't (#36). `init` and `rendered` carry an optional `generation`, which the SDK echoes so hosts drop stale paint acknowledgements (#172). `environment` messages keep their `sizing` (#140), and the optional layout tokens add `stage-inset-bottom` and `stage-cover` (#58, #150). Kit renderers report a frame's height before acknowledging their first paint (#95).

### Highlights

- **Changes and context** (#15, #36). On a pull request, or any comparison, the viewer shows the changes and what they need to be read rather than the whole projection with changes dimmed. Canvases lay out only what's in scope and lists fold the rest; `current_view` lists each change's context.
- **Swift public APIs and Xcode projects** (#27, #32). `swift-public-api` reads a Swift package's public declarations from compiler symbol graphs into the `api` renderer (`--trust`, or imported `*.symbols.json` without it). `xcode-modules` reads Xcode targets, module names, dependencies and imports from `project.pbxproj`, xcconfig files and Swift sources, without Xcode or `--trust`.
- **A quieter viewer** (#25, #58, #65, #77). One toolbar row with the mode and scope switches centred, revision chips and playback floating over the stage, a floating foot for the legend and summary, extraction progress said on the stage, and a projections list you can pin as a pane.
- **`DataTable` in the renderer kit** (#54). A sortable, accessible table for `/kit/react`, with the sort as a renderer control, change pills in Diff, a frozen first column and folds in the Changes scope.
- **Extractor helpers for Node** (#125). `import {request, result} from '@githubnext/projections/extractor'` gives JavaScript and TypeScript extractors the same zero-install API Python extractors have. `projections init` scaffolds use it.

### New built-ins

- `swift-public-api` extractor (#32).
- `xcode-modules` extractor (#27).
- `--theme chatgpt`, a theme seed for the ChatGPT and Codex apps (#74).

### Viewer and hosts

- The Changes, All and Noise scope beside the mode, in the viewer, the Inspector, the Copilot canvas and VS Code; summary figures and find narrow within the scope and recede rather than relayout (#15, #67, #75).
- One toolbar row: the mode and scope switches centred, the folded mode menu and the segmented controls in one box, and bars planned by one fit plan shared by every host, VS Code included (#25, #65, #66, #106, #109).
- The stage's utility area: revision chips in Side by side and Swipe, and playback floating over the stage; stacked panes meet at one rule (#57, #58).
- Pin the projections list as a pane from the title's menu (#77).
- A whole 35px header, so the toolbar and stage start on whole pixels; pane labels follow the chrome's bands, and the Copilot canvas draws rules in the app's own divider (#56, #64).
- `--theme claude` matches Claude's panes more closely (#47).
- Hosts share one view model, comparison session, playback, Space shortcut, running indicator and revision-label format, so settings carry across pairs and every UI behaves alike (#112, #113, #114, #115, #116, #117, #145, #148, #149).
- The agent viewer's connection is a state machine: reports arrive in order and echoes go to their page (#118). VS Code commands no longer wait forever on a webview (#111).
- A single notice draws without a list bullet, and the No changes notice's icon is centred (#60, #79).

### Renderers

- Built-in renderers never nest change colours, and a change region meets a group's edge in one line (#50, #61).
- Graph cards lose their weight bar; their accent band replaces the card's border, columns sit a route channel apart, and edges share one style with origin dots and whole-edge hover (#72, #73, #70, #187).
- Graph routes drawn differently never share a port, a track or a lane, and change runs draw one even outline; mid-animation, no frame hides a route under one drawn differently or draws one through a card (#198, #199, #211).
- `dependencies` fits narrow stages, and a card that presents other items carries them in `data-entity-aliases` so hover, selection and filters find it (#197).
- `database`: models draw at once while no filter comes; the Changes scope keeps what a changed row points at; a single-column key's changes read under its column; a column gaining or losing a key role reads as modified, the role in words; cards use the kit's frame (#63, #127, #128, #194, #201).
- `dependency-injection`: lifetimes are an inset pill, a rewired link's old route leaves with its card, closed generic names keep their arguments, and blocked links draw the least-overlapping route and report it (#76, #81, #107, #173).
- `api`: a wholly added or removed signature's box hugs its text (#195).
- `text-diff`: long lines wrap in one column, two, and one revision (#144).
- `runtime-policy`: the Changes scope keeps what a changed row's chips name (#83).
- `agentic-workflows`: the capability matrix has slanted headings (#184).
- `code-statistics`: the share chart fills a frame the host sizes and stands on the stage without a panel; a tool's variant (TSX) keeps its own colour; a modified row whose counts didn't change says what did (`edited, same line counts`, `+2 comment lines`); the diff rings show tiny slices; and the donut's total stays readable on a small stage (#178, #200, #210).
- Nested groups have concentric radii, and a group's border stays whole around its corners (#82).

### Renderer kit and SDK

- `DataTable`, `useTableProps` and `tableSortControls` (#54).
- The Changes scope for kit renderers: `mountRenderer`'s `scope` option folds a list (`{layout: 'fold'}`) or lays out only the scope's items (`{layout: 'subset', parts, context}`), with `Fold`, `useFolds`, `foldList`, `changesScope`, `scopedModel`, `followContext` and `layoutFilter` (#15).
- `pk-frame`, `pk-label` and `pk-holds-changes` classes, `holdsChanges` on `Group` and `EntityCard`, and `data-change-hue` for parts drawn in a change's hue (#50, #189, #190, #193).
- `SlantedHeading` and `useSlantedHeadings` (#184); `EdgeOrigins` and `raisedEdges` (#187); `textPill` and `pillMetrics` (#76).
- `routeBoxEdge` returns a `BlockedBoxEdge` with the least-overlapping route when no route clears the cards; `boxEdge` throws `NoRouteError`, still an `Error` (#107).
- `GraphCanvasProps` gains `labelLines` (long dotted names wrap) and `aliases` (#197); the SDK adds `entityAliasesAttribute` (#197).
- `useStageInsetBottom`, `useStageCover`, `useCoveredPadding` and `useScrolledPadding` keep content clear of the floating foot and utility area (#58, #150, #155).
- The SDK's `presentation` adds `changeContext`, `rowContexts`, `scopeRows`, `isContainment` and `viewScopes` (#15, #36).
- The kit keeps the filter a host sends with its documents (#171).
- `languageCategory` keeps a tool's variant (TSX) as its own category instead of folding it into its language's, and `categoryPalette` gives a language whose colour is nearly another's a free palette slot (#200).

### Authoring

- CLI hints and agent guidance lead with an agent running Projections and opening the viewer (#84).
- Comparator checks and comparisons stop when their caller's signal aborts (#104).
- A custom renderer in an npm workspace finds dependencies hoisted to the workspace root, a failed renderer build is retried when the projection is shown again, and when a build fails over an existing bundle the viewer's header and `current_view` say it shows the last build (#206).
- A renderer check's paint difference names the part only one side draws, instead of only saying its paint changes (#208).
- An npm manifest or lockfile among a projection's definitions fails with a message saying to move it, with its extractor, into a subfolder, instead of `unknown field devDependencies`; the definitions docs say where a projection's own files and reference data go (#212).
- `view screenshot --scenario` and the `screenshot` tool's `scenario` render a renderer scenario, and with no revisions a screenshot of a projection the viewer shows a scenario of renders that scenario rather than its suggested revisions (#207).
- `--root` naming a directory outside the working directory's repository (or from a folder that is no repository) runs in that directory's own checkout, so the Copilot canvas's `project` input can name a clone beside it (#205).

### Platform

- Browser launches wait for a cold start within the caller's budget (#93).
- Files the CLI replaces are renamed into place in a way open readers on Windows don't refuse (#90).
- Python extractors keep the `projections` module's cache directory as it was unpacked (#98).

### Fixes

- Covers and whole-pixel measurements use the frame's own pixels under a page's transform (#196).
- Graphs keep their opening view while a new scope is laid out (#131).
- A canvas whose fitted text falls within the opening check's 0.05px of the 8px floor opens fitted, as the check requires, instead of zooming a hair (#200).
- Repository-controlled text is read in linear time (code scanning's ReDoS and wildcard alerts) (#48).

## v0.2.0

Projections 0.2.0 adds built-ins for Rails, Swift packages and GitHub Agentic Workflows, makes the agent viewer easier to drive and to show in other apps (Claude Code's Preview pane among them), and tightens what runs without `--trust`. Read [Behaviour changes](#behaviour-changes) before upgrading: some can turn a passing check red.

### Security

- Custom renderers from a checked-out pull request ran without `--trust` (#19), and `--ci` treated artifacts from fork pull requests as official (#18). Both are fixed; see [Behaviour changes](#behaviour-changes).
- Upgrade from 0.1.0. If you used `--ci`, delete the `artifacts/`, `extractions/` and `generations/` directories in the [per-user cache](https://github.com/githubnext/projections/blob/main/docs/runner/caches.md) (`~/.cache/projections` on Linux, `~/Library/Caches/projections` on macOS, `%LOCALAPPDATA%\projections` on Windows).

### Behaviour changes

- **A repository's custom renderers run only with `--trust`** (#19). A custom renderer bundle is repository code, so it now follows the same rule as a custom extractor: `--trust` on the CLI, a trusted workspace in VS Code, `trust: true` in the Action. Before, a renderer from the working tree or any commit in `HEAD`'s history ran without trust, including a pull request's head once checked out. Without trust, hosts draw with the built-in renderer for the schema and show a notice.
  - The one exception is a bundle whose `index.html` and `renderer.json` are byte-identical to the ones the projection declares at the merge base with the default branch (`refs/remotes/origin/HEAD`; `git remote set-head origin --auto` sets it). Without `origin/HEAD` there is no exception.
  - `projections check`: a custom renderer's checks now fail without trust. Pass `--trust`, or `--no-render` to skip them. CI that checks such a projection needs `trust: true` in the Action, or `--trust`.
  - Authoring: uncommitted renderer edits differ from the default branch, so pass `--trust` to `view`, `serve`, `show --png` and `check` while you write a renderer. A renderer development server serves the package's live sources, so the Inspector and viewer use it only with `--trust`.
  - Scenarios: a bundle a scenarios document names runs only when named explicitly (`serve --fixtures … --renderer DIR`, or the projection's own bundle in `check`) or with `--trust`. VS Code's **Open Renderer Scenarios** passes the package's own renderer only in a trusted workspace, and warns otherwise.
  - `show --from` and `compare --before-extraction` now accept `--trust`, which allows only the renderer, since nothing is extracted.
- **`--ci` calls only authenticated artifacts official** (#18).
  - `--ci` downloads only from a successful run of the Projections workflow in this repository, for a `push` or a same-repository `pull_request`, never a fork's. The workflow is the one `--ci-workflow FILE` or the `ciWorkflows` setting names, else one whose file on the default branch uses `githubnext/projections`.
  - Artifacts v0.1.0 downloaded have no record of their run, so they aren't used until their run passes these checks; then the cached copy is reused in place with a new record, not downloaded again. To download afresh, delete the cache as [Security](#security) says.
  - An `--artifact DIR` is labelled imported (`official: false`) unless, with `--ci`, `gh attestation verify` verifies its manifest's attestation and that names a run passing the same checks. The Action's new `attest` input (default `false`; needs `id-token: write` and `attestations: write`) attests the artifact.
  - Provenance records how the run was established (`provenance.execution.ci.authentication`: `download` or `attestation`). In the Action, a pull request comparison's reused base side is now labelled imported. VS Code's badge reads **Imported** for an unauthenticated artifact, and **From CI** only for an official one.
- **The MCP App is removed** (#38). `projections mcp` no longer serves the viewer as an MCP App, the inline view that MCP Apps hosts such as Claude Desktop showed in the conversation (`ui://projections/viewer`, its `resources/*` methods and the app-only `viewer_request` tool). `projections mcp` and every tool remain: an MCP Apps host gets the same tools as any client, and `open_projection` gives the viewer's URL for the agent to open in its own browser.
- **The viewer keeps its URL across restarts** (#17).
  - The token and port are kept per project in the user cache, readable only by you, so a viewer restarted after `view stop`, its idle exit or a reboot serves the same link.
  - `projections view stop --rotate` forgets it: the next viewer gets a new token, and earlier links stop working.
  - `view --port N` and `view show --port N` refuse while the project's viewer runs on another port, and refuse a taken port rather than picking another.
- **The agent `compare` tool applies the viewer's definition to the viewer's pair** (#7). Comparing the pair the viewer shows, or a suggested pair such as a bookmark, without naming revisions now applies the definition the viewer applies (usually the working tree's) instead of the base revision's, so the result matches what's on screen and can differ from before. Pass `definition: base` for the previous choice. Given revisions keep the base/head rule.
- **A bare `python` or `python3` command runs Python 3** (#5). In an extractor's or prepare step's command, the runner tries the name as written, then the other name, then `py -3`, and runs the first that reports Python 3. A `python` that is Python 2 is passed over, and with no Python 3 the command fails. Name a path, such as `.venv/bin/python`, to run an interpreter as written. Inside a container (`--isolation container`), commands run as written.
- **`projections init` may put the agent skill elsewhere** (#22). Among `.agents/skills`, `.claude/skills` and `.github/skills`, it now picks the one holding most of the repository's own skills (the most widely read breaks ties) and says why. `--no-skill` writes none.

### Highlights

- **Rails built-ins** (#21). `rails-schema` reads `db/schema.rb` into the `database` renderer, and `rails-routes` evaluates the routing DSL into the `api` renderer. Both read files only: no Ruby, gems, Rails boot or database, no `--trust`, and every revision of a history.
- **Swift packages** (#23). `swift-package-dependencies` draws a Swift package's products, targets and dependencies, with `Package.resolved` versions, in the `dependencies` renderer. It reads `Package.swift` without running it, so it needs no `--trust` and no Swift toolchain, and fails naming the line it can't evaluate. `manifest: "dump-package"` has SwiftPM evaluate it instead (with `--trust`), and `manifestJsonPath` imports an export.
- **GitHub Agentic Workflows** (#29, #30, #31). A built-in extractor, comparator file and renderer for [gh-aw](https://github.com/github/gh-aw) workflows. They show what starts each workflow, what its agent can reach and write, and lock files out of date, and read each change by direction: a widened permission, network allowlist, tool, repository scope or safe output is a warning, and a narrowing is a note.
- **Claude Code's Preview pane** (#37). The viewer works in it: a renderer frame the pane blocks is reopened once as a Blob document in the same sandboxed frame. `projections view --theme claude` colors the page as the pane, and the agent guidance says how to run the viewer from `.claude/launch.json`.
- **Theme seeds** (#28). An app that shows the viewer in its own browser pane can color it as itself: `projections view --theme SEED` (or `view show`) takes a built-in seed's name, inline JSON or a file, and puts it in the link as `?theme=`. The seed is validated, and lives only in the link.
- **Named viewers and a projection menu** (#9). One viewer server shows up to 32 independent named viewers side by side: `--viewer NAME`, and `viewer` on the agent tools and the Copilot canvas. The viewer's title is a menu of the repository's projections, so the person can switch what it shows.

### New built-ins

- `rails-schema` and `rails-routes` extractors (#21).
- `swift-package-dependencies` extractor (#23).
- `github-agentic-workflows` extractor and the `agentic-workflows/v0` vocabulary (#29), the `agentic-workflows` comparator file (#30), and the `agentic-workflows` renderer, now the extractor's default (#31).
- `renderer-scenarios` extractor and the `scenarios/v0` vocabulary, which read a repository's renderer `scenarios.json` documents, and the `gallery` renderer, which draws each scenario with its own built-in renderer. Together they make a renderer gallery that needs no `--trust` (#24).

### Viewer and hosts

- Named viewers, and the projection menu in the title (#9).
- A stable viewer URL, `--port` on `view show`, and a 404 page for the bare port that says how to get the full link without revealing it (#17).
- The viewer works framed by a page that isn't a secure context, such as plain http or a custom scheme: page IDs and the engine's hashing no longer need one (#17). Chrome still refuses to load loopback in a frame of a plain-http page on another host (its Local Network Access checks), so such a pane can't show the viewer.
- When no page counts as open, `current_view` says what the viewer saw in the last 10 minutes: a page that never loaded its script or stopped asking, or requests without the token or for a non-loopback host (#17).
- `projections view screenshot --page` captures the viewer's own page, header and toolbar included, without counting as the person's page (#17).
- Claude Code's Preview pane: blocked renderer frames reopen as Blob documents, `--theme claude`, and `.claude/launch.json` guidance (#37).
- Theme seeds for apps that show the viewer in their own pane (#28).
- The `api` renderer lists changed rows first when a large API doesn't fit (#12).

### Authoring

- `projections explore --sweep` ranks projections by signal (rare, steady, noisy, quiet) and says which are likely noise (#22).
- `projections check` warns when a custom extractor's `data` holds churn-prone fields: counts, lists of things elsewhere, or line positions (#22).
- Misplaced evidence fields (`line`, `column`, `file`, `path`…) fail with a message saying where they go (#22).
- `bookmark run` takes `--definition-revision`, and compares bookmarks saved before their projection existed with the working tree's definition, saying so. The agent `compare` tool takes `definitionRevision` (#7).
- In the GitHub Copilot app, agent guidance shows projections in the Projections canvas (#8).
- Renderers can draw a built-in renderer nested inside them: `embedRenderer` in the renderer SDK asks the host for a built-in renderer's document by name, and the kit's `RendererProps` gain `environment` and `requestDocument`. Hosts serve only built-in renderers this way, never a URL, path or custom bundle (#24).

### Platform

- **Windows**: a bare `python3` or `python` in an extractor or prepare command outside a container runs the machine's Python 3 (see [Behaviour changes](#behaviour-changes)), so `init --language python` and `django-schema` work with a python.org install. `doctor` uses the same resolution, and Windows runs in CI (#5).
- Headless browser launches (`--png`, `check`, the `screenshot` tool, sweep thumbnails) are staggered across processes and retried once if the OS aborts one, and `check` and the Inspector service reuse a browser across renders. This avoids macOS's "quit unexpectedly" crashes under parallel runs (#20).

### Fixes

- A renderer edit written right after another, such as a formatter's or an agent's consecutive edits, is served instead of leaving old source on screen (#10).
- `bookmark run` no longer fails on bookmarks older than their projection, and its error suggests only an option that would work (#7).

## v0.1.0

The first release.
