---
description: "The Projections GitHub Action's Node scripts"
icon: workflow
---

# Projections GitHub Action

`action.yml` at the repository root; these are its dependency-free Node scripts.
Usage, inputs, permissions, trust and retention are in the
[setup guide](../../../docs/setup/ci.md); the artifact format is in the
[contracts](../../../docs/contracts/saved-documents.md#ci-artifacts).

```yaml
- uses: actions/checkout@v6
  with:
    persist-credentials: false
- uses: githubnext/projections@v0
```

The Action only produces: every run, push or pull request, projects the commit
the job checked out (`GITHUB_SHA`: on a pull request, GitHub's merge commit), in
place, uploads its extractions and summarizes them. It runs no Git command and
looks up no other run, so its outcome depends only on that commit. Comparing is
for consumers of the artifacts: `projections compare --ci`, the viewer, VS Code
and hosted views.

- `src/install.mjs`: Downloads `gh-projections-<os>-<arch>[.exe]` and its
  `.sha256` from the release (`gh release download`), checks the SHA-256, then
  the build provenance attestation (`gh attestation verify`). With
  `build-from-source: true`, builds the CLI from the action's own checkout (the
  default comparator and the rules interpreter, then
  `cargo build --release -p projections-cli`) instead.
- `src/collect.mjs`: Reads the `pull_request` or `push` event and runs
  `show --all <commit> --json --in-place` on the checked-out commit
  (`GITHUB_SHA`, or a push's commit). `--trust` is passed only when
  `trust: true`. It splits the batch into `projections/<id>.json` plus
  `projections.artifact.json`. Failed projections become error annotations and
  manifest entries with diagnostics; a projection whose build outputs the job
  didn't produce (`BUILD_OUTPUTS_UNAVAILABLE`) becomes a warning and a
  `not-produced` entry, which `fail-on-error` doesn't count. Each structural
  rule violation becomes an annotation on the code the CLI located it at; with
  `sarif: true` (and not from a fork's pull request), the CLI also writes the
  verification as SARIF (`--sarif`), which the next step uploads to code
  scanning with `github/codeql-action/upload-sarif` (category `projections`),
  and the violations aren't annotated.
- `src/snapshot.mjs`: With `snapshots`, renders each listed projection from the
  collected documents with `projections snapshot --from` (no extractor runs
  again; no token in its environment): the projected commit's extractions, light
  and dark, into `<id>.<theme>.png` plus a `snapshots.json` index. Failures are
  warnings.
- `src/publish.mjs`: Commits the snapshots through the Git database API (blobs,
  tree, commit, ref; never forced, no credentials on disk): on a push to the
  default branch with `snapshots-commit`, into `snapshots-path`, unless
  unchanged or the branch moved on; on a pull request from this repository with
  `snapshots-branch`, under `pull/<number>/` on that branch. Outputs the
  commit-pinned image URLs. A read-only token produces a warning.
- `src/summary.mjs`: Writes the job summary from the collected documents alone
  (no token in its environment): what was projected, a table of results, why
  each failed or wasn't produced, and how to compare the run's extractions
  (`projections compare --ci`) or open one (**Projections: Open Artifact…** in
  VS Code). Repository text is escaped and can't mention anyone; details that
  don't fit GitHub's limit are left out with a note. A hosted view is linked
  only when `hosted-url` is set.
- `src/comment.mjs`: With `comment: true`, creates or updates one comment marked
  `<!-- projections:sticky-comment -->` holding the same summary, with the
  snapshots' thumbnails (`<picture>` switching with the reader's theme) when
  `publish.mjs` committed them, else a link to the snapshots artifact. A
  read-only token (pull requests from forks) produces a warning, not a failure.

The pull request comparison, `.github/workflows/pull-request.yml` (a reusable
workflow callers run on `workflow_run`; see the
[setup guide](../../../docs/setup/pull-request-comments.md)), joins two runs'
artifacts and never extracts. Its scripts are in `src/pull-request/`, one per
job, with the pure logic in `lib.mjs` and `comment.mjs`:

- `resolve.mjs` (`actions: read`): finds the pull request run's artifact and the
  base branch push run's for the merge commit's first parent, downloads them
  (`zip.mjs` unzips in memory, keeping names inside the archive), checks each
  manifest against the run GitHub reports, and installs the newer of the two CLI
  releases with `install.mjs`.
- `render.mjs` (no token): compares each projection's two saved extractions with
  `projections compare --before-extraction … --after-extraction …` outside any
  repository and draws the changed ones with `projections show --from … --png`,
  a custom renderer from the base artifact's bundle (`--projections`), into
  `comparison.json` and `<id>.<theme>.png`.
- `publish.mjs` (`contents: write`, `pull-requests: write`): commits the images
  with `commit.mjs` under `pull/<number>/compare/` on the snapshots branch, and
  creates, updates or deletes the one comment marked
  `<!-- projections:pull-request-comparison -->`.

`collect.mjs` copies each custom renderer's built bundle into the artifact at
`renderers/<id>/` (`renderer-bundle.mjs`) for it.

With `attest: true`, `actions/attest` attests the manifest (on pushes and pull
requests from this repository), so `projections --ci --artifact DIR` can
authenticate a downloaded copy.

`actions/upload-artifact` uploads the directory as the `projections` artifact,
and the snapshots as a separate `<artifact-name>-snapshots` artifact, so the
artifact holds exactly the files its manifest lists, as the
[contract](../../../docs/contracts/saved-documents.md#ci-artifacts) requires.
Workflow expressions reach scripts only through environment variables, and the
CLI runs with an argument vector, never a shell string. The release token is
passed to the install and comment steps only, never to the step that runs
extractors.

```sh
npm test --workspace @githubnext/projections-action
```

The tests cover the pure helpers (the summary's wording, escaping and size limit
included), run `collect.mjs` and `summary.mjs` against real Git repositories
with the built CLI (pull request and push, including a projection whose build
outputs weren't produced), check with a stand-in CLI and a failing `git` and
`gh` that no Git command runs and no other run is looked up, run `snapshot.mjs`
with the built CLI and the local Chrome, Chromium or Edge (skipped with a
message when none is installed, except in CI), run `publish.mjs` against an
in-memory stand-in for GitHub's Git database API, run the pull request
comparison's three scripts end to end against a fuller stand-in
(`test/fake-github.mjs`: runs, artifacts, pull requests and comments) on a
repository with a base and a pull request, and run `install.mjs` with a fake
`gh` to prove the checksum is enforced before the attestation. To run the Action
itself in CI on a synthetic repository (with `build-from-source: true`),
`PROJECTIONS_TEST_EVENT_NAME`, `PROJECTIONS_TEST_EVENT_PATH`,
`PROJECTIONS_TEST_REF` and `PROJECTIONS_TEST_SHA` replace the workflow's own
event; they are for that test only.
