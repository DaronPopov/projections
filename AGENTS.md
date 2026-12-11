# Projections

This file is for agents working on Projections itself. To set up Projections in
someone's repository, follow [SETUP.md](SETUP.md) instead.

This repository must build and run from a fresh clone, without credentials,
private repositories or files outside it; `npm run check:boundaries` enforces
it.

## Invariants

All of them are in [CONTRIBUTING.md](CONTRIBUTING.md#invariants), and
`tools context` prints them. This one shapes every display decision, so it's
here too:

**No text heuristics: renderers never infer meaning from text shape.**

- Meaning is declared upstream. Extractors, vocabularies and definitions say
  what a value is (a label's format and code runs, a kind's noun, a field's
  display name), and renderers, the kit, the SDK and hosts apply it.
- An undeclared value gets a fixed, documented default, never a guess: shown as
  written, uninflected, in one documented font (raw data keys and labels in the
  code font).
- No fonts guessed from text, and no word lists or language rules: nothing
  picks a font, casing, wording, grouping or colour from what text looks like
  (its casing, separators, word count or suffixes), and nothing pluralises,
  singularises or capitalises by English rules or by a list of words. A custom
  renderer may do so for itself; the SDK, the kit and the built-ins don't.
- Where a line may break is layout, not meaning: it comes from the kit's one
  break rule (`textBreaks`), never a renderer's own. Fitting text to measured
  width is geometry, and parsing source code in an extractor is its job.

If a picture needs to know what text is, add the declaration (and its default)
rather than a classifier.
[The audit](docs/design/text-heuristics-audit.md) lists the heuristics still in
the repository, the owner's decisions and the pull requests that remove them;
don't add to it. ESLint stops renderer, kit and host code importing the SDK's
text classifiers and word rules
([linting](docs/maintainers/linting.md#rules-of-our-own)).

## Working here

Ask the repository rather than this file: `tools` is its command line for
agents. Here `tools` means `npm run tools --`, run from the repository root
(`npx tools` works too). If `tools link` has put `projections-tools` on `PATH`,
that runs the same commands from anywhere, using the checkout you are in.

- Agentic contributions are welcome everywhere in this repository _except_ for
  root README prose. That must be human authored. If root README changes are
  needed, ask the human user to provide verbatim content or edit the file.
- Start every session with `tools context`: purpose, areas, toolchains, git
  state, changed packages and the invariants (kept in
  CONTRIBUTING.md#invariants).
- Find your way with `tools map`, `tools explain <path>` and
  `tools docs search <words>`.
- Everything that ships, or that something shipped depends on, lives in
  `packages/`; repository infrastructure (the `tools` CLI, `tools/scripts/`,
  `tools/storybook/`, workflows) stays outside it. Shipped code never imports
  `tools/` at run time.
- Verify cheapest first, and broaden only once the narrower step passes: builds
  and test runs are slow and memory-hungry, and on a busy machine they wait for
  a slot, so don't spend one to find a type or compile error.
  1. `tools check --fast`: lint, `cargo check` and typecheck of only what
     changed, the format check CI runs (the whole tree, in under a second), and
     the repository rules. It builds and tests nothing.
  2. `tools build <workspace>` when a test needs built output: that workspace
     and what it depends on, rebuilding only what is out of date. Not
     `npm run build`, which rebuilds every workspace, the release CLI and
     Storybook included.
  3. The narrowest tests: `tools test <workspace or crate>`, with
     `--filter <name>` for the tests you touched (and `--browser <project>` for
     one browser project). It first builds what a workspace's unit tests read
     that is out of date, so they never run against old output (`--no-build`
     tests the output as it is, and says what is out of date).
  4. `tools check --affected` and `tools test --affected`, then the full
     `tools check` before handing off.

  Each reports `{file, line, message}` problems and what to run next.

- For any pull request users would notice, add a changelog fragment at
  `changelog.d/<pull request number>.md` instead of editing `CHANGELOG.md` (see
  [changelog.d/README.md](changelog.d/README.md)) and check it with
  `tools changelog`. For pull requests users won't notice, apply the
  `no changelog` label instead.
- Run `npm ci` only in a fresh checkout or when `tools doctor` says
  `node_modules` doesn't match the lockfile.
- Built-in renderers follow the same rules as custom ones: the
  [renderer guide](packages/renderers/README.md) and the "Visual craft" list in
  [create a projection](docs/agents/create-projection.md#visual-craft). That
  includes the standing rule that a modified item shows what changed in it (each
  changed field's old and new value), never only that it changed.
- Model a lifecycle (anything with more than two states, a timer, a poll or a
  result that comes back later) as an explicit state machine with
  `@githubnext/projections-machine`, not with boolean refs, effect timers or
  setters called from callbacks: see
  [the state machines guide](docs/guides/state-machines.md). Every machine gets
  an `explore` test, and `npm run check:machines` stops implicit lifecycles from
  growing.
- Write a decision as a named, documented rule (a helper, a lookup table or a
  function that returns early), never nested ternaries, and put sizes,
  thresholds, limits and timings in the package's `constants.ts` with a comment
  each, never inline: lint enforces both (`no-nested-ternary`,
  `constants/no-bare-numbers`; see
  [linting](docs/maintainers/linting.md#rules-of-our-own)).
- Browser suites run only as `tools test <workspace> --browser <project>`: one
  project at a time, never in parallel.
- Never edit generated files by hand: `tools explain` says whether a file is
  generated, `tools generated` lists them and `tools fix` regenerates them.
- Install packages only through the committed `.npmrc` registry; `tools doctor`
  checks it.
- `tools --help` and `tools --llms` describe every command.
- Report friction with `tools feedback "<summary>"`. It drafts an issue; only
  `--submit`, with the person's agreement, files it.

## Cloud sessions

GitHub Copilot cloud agent runs on an Ubuntu GitHub Actions runner prepared by
[`copilot-setup-steps.yml`](.github/workflows/copilot-setup-steps.yml) before
the agent's first step. It installs the Node version from `.node-version` and
the Rust toolchain pinned in `rust-toolchain.toml` (with Clippy, rustfmt, and
the Wasm target), runs `npm ci`, and installs Considered. Next, it builds every
workspace with `npm run build` (native engine, CLI, and Storybook included) and
installs Playwright's Chromium and WebKit with their system packages. Compiled
Rust dependencies come from a cache saved only by runs on `main`. Setup also
exports CI's release profile (`CARGO_PROFILE_RELEASE_LTO=false` and
`CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16`); without them, the next build
recompiles the CLI and every crate under it. Setup finishes with `tools doctor`,
so the session log shows what's ready and what's missing.

Verify in the order above. Because setup already built everything, `tools build`
and `tools test` only rebuild what the session changes, and `--browser` works
with any Chromium or WebKit project.

A few things still require CI or a local machine:

- WebKit on macOS. Linux WebKit runs every browser suite in the cloud, while the
  renderer harness on macOS WebKit (the platform Safari uses) runs only in CI's
  `browser-macos` job.
- The macOS and Windows suites, the Windows VS Code smoke test, and the release
  proofs, all of which run only in CI (see
  [platform coverage](docs/maintainers/runner-coverage.md#platform-coverage)).
- The opt-in native extractor suites (.NET, Django, Spring, SCIP, and
  Terraform). Setup doesn't install the toolchain versions CI pins for them.
- The generated reference docs, which need the pinned nightly that
  `tools doctor` names. Without it, `tools check` skips the docs gate.

Copilot only uses `copilot-setup-steps.yml` from the default branch, so edits to
it take effect for sessions once merged. A pull request that modifies the file
runs it as a regular workflow, showing whether it still works.
