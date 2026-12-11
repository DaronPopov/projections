# Add Projections to CI

Once you've [adopted](quick-start.md#step-3-adopt-the-useful-ones) the
projections worth keeping, wire them into CI so every pull request and push
projects the commit it built—without anyone needing to run anything locally. All
it takes is one step in your workflow using the Projections GitHub Action. It
writes a summary of what it projected to the workflow run (and optionally posts
a pull request comment) and uploads the extractions as an artifact. CI only
produces extractions; you [compare and review them](#reviewing-the-results)
locally, in VS Code or in a hosted view.

Because the best place for that step depends on how your CI is set up, nothing
modifies your workflows automatically. Instead, paste this prompt into your
coding agent—it reads your workflows, suggests where the step belongs, and shows
you the diff before writing anything:

```prompt Copy Add to CI prompt
Add Projections to this repository's CI: run `projections help agents ci` and follow what it prints.
```

In VS Code, clicking **Add to CI…** in the Explore view (or running
**Projections: Add to CI…**) sends the same prompt to your agent or opens this
page. If you'd rather wire it up yourself, read on.

## The step

```yaml
- uses: githubnext/projections@v0
```

Make sure the job's checkout doesn't persist credentials:

```yaml
- uses: actions/checkout@v6
  with:
    persist-credentials: false # extractors never see the token
```

Here's why each setting matters:

- **The commit the job checked out** is what the step projects, on pushes and
  pull requests alike: on a pull request that's GitHub's merge commit
  (`refs/pull/<number>/merge`), the same commit your build and tests ran on. It
  reads what's on disk and runs no Git commands of its own, so the default
  shallow checkout is enough. It never compares: the
  [consumers of its extractions](#reviewing-the-results) do.
- **`persist-credentials: false`** keeps the token out of `.git/config` so no
  repository code running in the job can read it. This is required when using
  [`trust: true`](#trust), which runs code from the pull request. Without trust,
  the Action doesn't execute repository code, so it adds no new exposure beyond
  your existing steps.
- **Events:** the Action runs on `pull_request` and `push`. Any other event
  (`merge_group`, `workflow_dispatch`, `schedule`, `release`) fails the step,
  and `pull_request_target` is rejected outright because it would run pull
  request code with the base repository's secrets. Run it on pushes to your
  default branch as well as pull requests, so the commits pull requests merge
  into have their own extractions to be compared with.
- **Permissions:** `contents: read` is all you need, since uploading an artifact
  requires no extra permission. See [Permissions](#permissions) if you turn on
  features that write back to the repository or pull request.

The Action automatically runs every projection defined in your repository, so
adopting more projections later requires no CI changes.

## Where it goes

Build, test, lint, project: projecting is one more thing CI does to the commit
it checked out, and it works best the way a linter does, after the steps that
build and test that commit. It can use whatever they produced, including the
files a definition declares as
[build output](../runner/execution.md#build-outputs), such as exported reports
or indexes that Git ignores.

In most repositories, **adding the step to the job that already builds your
code** is the best fit. If you have a single CI workflow that installs
dependencies, builds, tests, and lints, your toolchains and packages are already
in place there—a separate workflow would repeat that expensive setup. Drop the
step in after install, build and test, update that job's checkout as shown
above, and guard the step if the workflow also triggers on other events:

```yaml
name: CI
on:
  pull_request:
  push:
    branches: [main]
  merge_group:
permissions:
  contents: read
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
        with:
          persist-credentials: false # added for Projections
      - uses: actions/setup-node@v6
        with:
          node-version-file: .node-version
          cache: npm
      - run: npm ci
      - run: npm run build
      - run: npm test
      - run: npm run lint
      - uses: githubnext/projections@v0 # added: after build and test
        if: ${{ !cancelled() && (github.event_name == 'pull_request' || github.event_name == 'push') }}
```

A few things to keep in mind when adding it to an existing job:

- **When a test fails:** a failing step skips everything after it, so combine
  your event guard with `!cancelled()`, as above, to report projections whether
  or not the tests passed. If the build itself fails, its own step already fails
  the job; projections whose declared build output it didn't write are reported
  as [not produced](#not-produced), and extractors that need its other output
  fail, each reported on its own.
- **Steps that produce what a projection reads:** put them before the
  Projections step. The Action extracts the checked-out commit in place, on
  pushes and pull requests alike, so a projection reads the files its definition
  declares as build output from the job's working tree. When such a step is
  skipped, by an `if:` condition say, its projections are reported as
  [not produced](#not-produced) rather than failed.
- **Steps that modify tracked files:** the Action extracts the checked-out
  commit in place, reusing your installed dependencies and build artifacts as
  long as tracked files haven't been altered (untracked and ignored files like
  `node_modules` and `dist` are fine). Place it ahead of any step that rewrites
  tracked files, such as an auto-formatter or version bumper.
- **Steps that push:** setting `persist-credentials: false` will break any step
  that commits or pushes using the checkout's saved credentials. The cleanest
  fix is to pass a token directly to that step (for example, pushing with
  `git push` to `https://x-access-token:${{ github.token }}@github.com/…`, or
  passing a `token` input to an action). If the job doesn't need
  [trust](#trust), you can leave checkout credentials enabled; otherwise, move
  Projections into its own job.
- **Matrix jobs:** running the step in every matrix cell causes each one to
  upload an artifact with the same name, which fails. Restrict it to a single
  cell (for example, `if: matrix.os == 'ubuntu-latest' && matrix.node == 24`) or
  run it in a non-matrix job.
- **Multiple workflows:** pick the job whose environment matches what your
  extractors need. Run `projections list` to see which projections execute
  repository code (and therefore need [trust](#trust)), and `projections doctor`
  to see the toolchains and declared prepare steps they use. File-only
  extractors need no toolchain setup at all, so they work in any job or in their
  own workflow.
- **Monorepo projects:** for a project living in a subdirectory, set
  `working-directory` to that path inside the job that builds it.

If no existing job sets up what your extractors need, if every projection only
reads files, or if your build job can't accommodate the step (for instance, it
pushes and requires trust), give Projections **a workflow of its own** at
`.github/workflows/projections.yml`:

```yaml
name: Projections
on:
  pull_request:
  push:
    branches: [main]
permissions:
  contents: read
jobs:
  projections:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
        with:
          persist-credentials: false # extractors never see the token
      - uses: githubnext/projections@v0
```

Adjust the default branch, runner (`runs-on`), and path filters to match your
repo. If any projection needs your toolchain, add the required setup and install
steps ahead of the Projections step, or declare them as
[prepare steps](../runner/environments.md) in
`.github/projections/environment.json`.

A `paths` filter on `pull_request` decides whether a pull request's merge commit
has an extraction at all. GitHub starts no run when none of the pull request's
changed files match (it looks at the whole pull request, not the latest push),
so CI has nothing of that commit to compare, and
[`projections compare --ci`](#when-ci-hasnt-projected-a-side) says no run of the
workflow ran for it. A projection that reads only the commit's files is then
extracted locally instead. A projection that reads [build output](#not-produced)
can't be, so a pull request the filter skips has no comparison for it: leave
`pull_request` unfiltered in the workflow that produces that output if every
pull request should be comparable.

## What it projects

The Action projects one commit: the one the job checked out. On a push that's
the pushed commit; on a pull request it's GitHub's merge commit
(`refs/pull/<number>/merge`), the pull request applied to its base branch, which
is what your build and tests ran on. It runs `projections show --all <commit>`,
with `GITHUB_SHA` naming the commit, and passes `--in-place`, so every
projection is extracted on the checkout with everything the job set up: the
dependencies it installed and the build output it produced (including the files
a definition declares as [build output](../runner/execution.md#build-outputs)),
as long as tracked files are unmodified.

The step is pure: its outcome depends only on its own commit. It reads what's on
disk, extracts nothing but that commit, runs no Git commands of its own, never
looks up other runs or their artifacts and reaches the network only to install
the CLI, so rerunning it gives the same result whether or not any other run has
finished. It uploads one document per projection along with a
`projections.artifact.json` manifest as an Actions artifact named `projections`
(see the [artifact contract](../contracts/saved-documents.md#ci-artifacts)). The
summary (and, with `comment: true`, the comment) lists each projection of that
commit with its status and verification, and gives the commands that
[compare it](#comparing-a-pull-request) with `projections compare --ci`.

Before running anything, the Action downloads the matching CLI binary for the
runner's OS and architecture from GitHub Releases and verifies both its
`.sha256` digest and its build provenance attestation via
`gh attestation verify`. By default, it picks the CLI release matching the
Action's version tag: `@v0.1.0` installs v0.1.0, and `@v0` tracks the latest
stable v0 release without jumping to v1. Each stable release advances its major
tag (`v0`), while pinning a commit SHA, branch, or `@latest` installs the latest
release. Without a token, the Action resolves "latest" once, from where
`github.com/<repository>/releases/latest` redirects (not the API), and pins the
downloads and the verification to that release's tag.

<!-- prettier-ignore -->
| Input | Default | Meaning |
|---|---|---|
| `trust` | `false` | Pass `--trust`, so extractors that run repository code run. See below. |
| `summary` | `true` | Write what was projected, each projection's status and its verification results to the job summary. |
| `comment` | `false` | Also post the summary as one pull request comment, updated on each run. Like the summary, it reports only this run's projections. Needs `pull-requests: write`. |
| `retention-days` | repository default | How long GitHub keeps the artifact. |
| `attest` | `false` | Attest the artifact's manifest with [GitHub artifact attestations](#attesting-the-artifact). Needs `id-token: write` and `attestations: write`. |
| `fail-on-error` | `false` | Fail the job when a projection fails (`error`). By default failures are reported per projection, in the summary and as annotations, and the job succeeds. A projection that's [not produced](#not-produced) never fails the job. |
| `enforce` | `true` | Fail the job when a projection's [structural rules](../guides/structural-verification.md#enforce-it-in-ci) fail. Each verification is in the artifact beside its extraction, and its violations are annotations either way (or code scanning alerts, with `sarif`). |
| `sarif` | `false` | Upload the structural verification to [code scanning](../guides/structural-verification.md#sarif-and-code-scanning) instead of annotating its violations. Needs `security-events: write`, and in a private repository `actions: read` and GitHub Code Security. Skipped from forks' pull requests. |
| `snapshots` | none | Projection IDs to render as PNG [snapshots](#snapshots), light and dark. |
| `snapshots-commit`, `snapshots-path` | `false`, `.github/projections/snapshots` | On pushes to the default branch, commit the snapshots for embedding in a README. Needs `contents: write`. |
| `snapshots-branch` | none | On pull requests from this repository, commit the snapshots to this dedicated branch so the comment shows them. Needs `contents: write`. |
| `version` | the Action's version | A CLI release such as `v0.1.0`, a major version such as `v0` (its newest stable release), or `latest`. |
| `build-from-source` | `false` | Build the CLI from the Action's source instead (needs Rust), for testing unreleased versions. |
| `cli-path` | none | Use a CLI an earlier step installed and verified instead, [where the job can't reach github.com](#where-the-cli-comes-from). |
| `working-directory`, `artifact-name`, `hosted-url`, `token`, `cli-repository` | | Less common settings, documented in `action.yml`. |

### Where the CLI comes from

The release is public on github.com. On GitHub Enterprise Cloud with data
residency (`*.ghe.com`) or GitHub Enterprise Server, the job's token belongs to
that host, so the Action never sends it to github.com. It also uses no token
when `token` is empty. Without a token, it downloads the binary, its `.sha256`
and its attestation bundle (`<asset>.sigstore.json`) from the release on
github.com, then verifies the bundle with `gh attestation verify --bundle`.
Every certificate in it must name exactly the release's approval workflow
(`release-approval.yml`) at the release's tag, and githubnext/projections's
repository ID. So an older release, another workflow in the repository, a
renamed repository or one that took the name can't pass. It fetches only
Sigstore's trust roots, from static CDNs (`tuf-repo-cdn.sigstore.dev` and
`tuf-repo.github.com`). It makes no GitHub API request: `@v0` installs the
Action's own version, read from its checkout. Three cases do call the public API
(`api.github.com`), which limits requests without a token. A release up to
v0.4.0 has no bundle, so its attestations come from the attestations API; a
later release without one fails instead. An explicit `version: v0` on an Action
pinned to a branch or commit, or `@v0` with another `cli-repository`, lists the
releases. And any other `cli-repository` looks up its repository ID, which the
verification then requires instead of githubnext/projections's. Verification is
never skipped. If it can't be done (for example, because the job can't reach
those hosts or has hit github.com's rate limit for requests without a token),
the step fails. In that case, set `build-from-source: true`, or install and
verify the CLI in an earlier step and pass its path as `cli-path`:

```yaml
- run: |
    # An empty gh configuration of its own, so none on the runner (such as an
    # api_host gateway for github.com) can send the token anywhere else.
    export GH_CONFIG_DIR="$(mktemp -d)"
    gh release download --repo githubnext/projections --pattern gh-projections-linux-amd64 --dir "$RUNNER_TEMP"
    gh attestation verify "$RUNNER_TEMP/gh-projections-linux-amd64" --repo githubnext/projections
    chmod +x "$RUNNER_TEMP/gh-projections-linux-amd64"
  env:
    GH_TOKEN: ${{ secrets.GITHUB_COM_TOKEN }} # a github.com token, never the job's own
    GH_HOST: github.com # so gh sends that token only to github.com
- uses: githubnext/projections@v0
  with:
    cli-path: ${{ runner.temp }}/gh-projections-linux-amd64
```

The Action doesn't download or verify a `cli-path` CLI, so that step must verify
it, from wherever your organization mirrors it.

On github.com with a token, the Action downloads the release with
`gh release download` and verifies it online with
`gh attestation verify --repo githubnext/projections`. That shows one of the
repository's workflows built the binary, not which release it is or which
workflow signed it: the pins above apply only to the install without a token.
Either way, the Action runs the `gh` and `curl` it finds on `PATH`, never ones
in the checkout, and gives `gh` an empty configuration directory of its own, so
no `gh` configuration on the runner can send the token anywhere but github.com.

### Not produced

A definition can declare files that an earlier step builds, such as exported
reports, as [build output](../runner/execution.md#build-outputs)
(`execution.buildOutputs`). When they aren't in the checkout because nothing in
this job produced them (an OpenRewrite recipe step that was skipped, for
example), the projection is reported as _Not produced_ with the reason
(`BUILD_OUTPUTS_UNAVAILABLE`, naming the globs), gets a warning annotation, and
is recorded in the manifest as `not-produced` with that diagnostic.

Whether build output exists is decided by the job's earlier steps: a skipped or
conditional step is a legitimate state, and a build that broke has already
failed its own step. So a projection that isn't produced never fails the step
and doesn't count toward `fail-on-error`, which counts only projections whose
extractors failed (`error`). The Action's `not-produced` output gives the count,
and consumers of the artifact see the status in its manifest, so
[`projections compare --ci`](#when-ci-hasnt-projected-a-side) says that side
wasn't produced.

## Permissions

On its own, the step only needs `contents: read`—uploading an artifact needs no
extra permission. Add `pull-requests: write` only if you enable `comment: true`,
and `contents: write` only for `snapshots-commit` or `snapshots-branch`. When
editing an existing workflow, scope `permissions:` to that specific job rather
than the entire workflow. If you enable `trust: true`, keep the job restricted
to read-only permissions and no secrets (see [Trust](#trust)). Pull requests
from forks never receive a writable token, so they won't get a PR comment,
though their job summary and artifact are still generated.

### Attesting the artifact

Turning on `attest: true` uses `actions/attest` to attest
`projections.artifact.json`, which records the SHA-256 of every document in the
artifact. Anyone downloading that artifact can then authenticate it: running
`projections show <commit> --ci --artifact DIR` verifies the manifest with
`gh attestation verify` and treats it as the commit's official extraction only
if the attestation points to a run of this repository's Projections workflow on
a push or an in-repo pull request. Without an attestation, an imported directory
is still reusable, just labelled imported.

Attestation requires `id-token: write` and `attestations: write` on the job, and
the repository must have artifact attestations available (all public
repositories, or private repositories on GitHub Enterprise Cloud). Fork pull
requests skip attestation because they don't receive an `id-token` and aren't
the repository's own CI output.

## Snapshots

Passing `snapshots` tells the Action to render the listed projections into light
and dark PNG images using the real renderer via
[`projections show --png`](../runner/commands.md#images) and the runner's
installed Chrome (GitHub-hosted runners include Chrome; set `browser` if yours
doesn't). It renders straight from the documents it just collected without
re-running extractors, and the render step receives no token.

Snapshots show the commit the step projected, and only that commit:
`<id>.light.png` and `<id>.dark.png`, for the pushed commit or a pull request's
merge commit. The images and a `snapshots.json` index are uploaded in a separate
`projections-snapshots` artifact so the `projections` artifact matches its
manifest exactly. Snapshot failures are logged as warnings and never fail the
job. Because a custom renderer is repository code, snapshots only use it when
`trust: true` is set; otherwise they fall back to the built-in renderer for that
schema and log a note.

A job that runs as root, such as one in a `container:`, can't start Chrome with
its sandbox on. Set `browser-no-sandbox: true` there to turn the sandbox off;
the log then carries a warning saying so. This is a security trade-off: a custom
renderer the snapshots draw with (with `trust: true`) then runs without the
browser's process isolation, so a renderer that exploits a browser bug reaches
the job's container as root. Turn it on only where the container is itself the
isolation. GitHub-hosted runners without a container don't need it.

```yaml
permissions:
  contents: write       # snapshots-commit and snapshots-branch
  pull-requests: write  # comment
# …
      - uses: githubnext/projections@v0
        with:
          snapshots: architecture, files
          snapshots-commit: true                # pushes to the default branch
          snapshots-branch: projections-snapshots # pull request comments
          comment: true
```

**Embedding in a README.** With `snapshots-commit: true`, pushes to the default
branch commit any changed images to `snapshots-path` (by default
`.github/projections/snapshots`) through the GitHub API, similar to the original
repo-visualizer Action's `should_push`. Unchanged images don't create empty
commits, nothing is pushed if the branch moved in the meantime, and commits made
with `GITHUB_TOKEN` won't trigger recursive workflows. Embed them with a picture
element so they adapt to the reader's theme:

```html
<picture>
  <source
    media="(prefers-color-scheme: dark)"
    srcset=".github/projections/snapshots/files.dark.png"
  />
  <img
    alt="Repository files"
    src=".github/projections/snapshots/files.light.png"
  />
</picture>
```

**Showing in pull request comments.** Because GitHub comments can't render
Actions artifacts inline, setting `snapshots-branch` commits an in-repo pull
request's images under `pull/<number>/` on a dedicated orphan branch (created
automatically if missing, and never your base or head branch). The comment then
embeds theme-aware thumbnails of the merge commit, pinned to the snapshot
branch's commit. Readers need read access to the repository, just as they do for
the code. Fork pull requests receive a read-only token, and without
`snapshots-branch` nothing is committed—in both cases, the comment links to the
snapshots artifact instead. The branch accumulates commits as images change, and
you can delete it anytime to start fresh.

## Reviewing the results

CI produces each commit's extractions; whatever reviews them compares saved
extractions, joining the runs that produced each side. Because each run depends
only on its own commit, a consumer can tell whether all the data it needs has
been produced yet, and rerunning a pull request's checks never changes what they
report.

- **In the job summary:** every run reports what it projected (the pushed commit
  or a pull request's merge commit) and lists each projection's status
  (extracted, [not produced](#not-produced) or failed) with its verification
  results. Failed projections show diagnostics and appear as workflow
  annotations. The summary ends with the `projections compare --ci` commands
  that compare the commit. With `comment: true`, that same summary (plus any
  snapshots) is posted and updated as a single pull request comment.
- **On your machine:** `projections compare --ci` compares CI's extractions of
  two commits, as [Comparing a pull request](#comparing-a-pull-request) shows,
  and says when CI hasn't produced one of them yet.
- **In VS Code:** if you use the VS Code extension, download and unzip the
  `projections` artifact, then open `projections/<id>.json` with **Projections:
  Open Artifact…** (or from the Explorer context menu). It displays the saved
  extraction without executing anything; any provenance (including whether it
  claims to be official) comes from the document itself.
- **In a hosted view:** because the artifact adheres to a
  [documented contract](../contracts/saved-documents.md#ci-artifacts), external
  services can render it too, showing each projection's status from the
  manifest. Set `hosted-url` to that service's origin (for example,
  `https://projections.example`), and both the job summary and pull request
  comment will link straight to its view of the pull request or commit.
  Projections doesn't provide such a service;
  [viewing saved documents outside the CLI](../guides/embedding.md#viewing-saved-documents-outside-the-cli)
  covers what is supported today.
- **Without CI:** [`projections pr <number>`](../runner/pull-requests.md)
  compares a pull request's merge base with its head on your machine, from Git
  objects, without trusting the pull request's code. It's a local tool and
  doesn't read CI's artifacts.

## Comparing a pull request

`projections compare --ci` reuses CI's extractions for both sides: it downloads
each commit's `projections` artifact with `gh` from this repository's own
completed Projections workflow runs and verifies it. A run that failed after
uploading it, because a
[structural rule](../guides/structural-verification.md#enforce-it-in-ci) failed
say, counts too: rules judge the extraction, they don't withhold it (see
[CI artifacts as a source](../runner/caches.md#ci-artifacts-as-a-source)). For a
push, compare the pushed commit with its parent:

```sh
projections compare --ci --all <sha>^..<sha>
```

A pull request run projected GitHub's merge commit, so review the pull request
as CI built it by fetching that commit and comparing it with its first parent,
the base branch's tip that GitHub merged into (which that branch's own push run
projected):

```sh
git fetch origin <merge-commit-sha>
projections compare --ci --all <merge-commit-sha>^1..<merge-commit-sha>
```

To find a pull request run's extraction of a merge commit, the CLI also looks at
the `pull_request` runs for the merge commit's second parent, the pull request's
head, and uses the one whose artifact's manifest names that merge commit. The
job summary prints these commands with the commits filled in. CI's extractions
are available for as long as GitHub keeps their artifacts (`retention-days`).

When what produced the two sides differs besides the code (a changed
[configuration file](../contracts/definitions.md#configuration) such as an
OpenRewrite recipe, or another release of the extractor), the comparison leads
with it: "The extractor's configuration changed (`rewrite.yml`): these 52
changes may come from it rather than from the code." It reads that from the two
extractions alone, so nothing is extracted again. The job summary names the
configuration files each extraction recorded.

Comparing two extractions that separate runs produced, even on different
machines, is sound because noisy values are declared: an extraction marks values
that vary between runs or machines, such as timings or counts,
[`volatile`](../contracts/extractions.md#volatile-data) with tolerances, and a
difference within its tolerance isn't a change.

### When CI hasn't projected a side

With `--ci` (or `--artifact DIR`), the CLI says when CI hasn't projected a side
instead of silently extracting it locally. Each affected comparison gets a
notice such as "CI hasn't projected `files` at `abc1234def567`: run 123 is
in_progress, so it may not be produced yet. It was extracted here instead.",
with one of these reasons:

- A run for that commit is still queued or in progress.
- The run finished without publishing the artifact, by failing before the
  Projections step, for example.
- The run's artifact recorded the projection as not produced or failed, with its
  diagnostic.
- The run projected it with another definition.
- No run of the Projections workflow ran for that commit: its triggers, such as
  a `paths` filter, skipped it.
- No run of the Projections workflow has published an artifact for that commit.

If the side can't be extracted locally either (its build output exists only in
CI, say), the error leads with that reason. Rerun the comparison once CI has
produced it.

## Trust

The Action enforces the same [trust rule](../guides/how-it-works.md#trust) as
the CLI. Built-in extractors that only read files always run. Custom extractors
and built-in extractors that invoke your toolchain require `trust: true`;
without it, they appear as failed projections explaining why they were skipped.
Custom renderers are repository code as well, so [snapshots](#snapshots) only
use them when `trust: true` is enabled.

On a pull request, `trust: true` runs code from the pull request's head in CI.
Only enable it on the standard `pull_request` event (never
`pull_request_target`), with no secrets, read-only permissions, and
`persist-credentials: false`—matching how GitHub already isolates workflows for
fork pull requests. If a build job already runs tests on pull requests, it
already executes pull request code, so adding Projections there with
`trust: true` stays within the same trust boundary. Reading the resulting
artifact never executes repository code: the job summary, **Projections: Open
Artifact…**, and hosted views only display saved documents.

## Migrating from `compare: true`

Earlier versions of the Action could compare a pull request's merge base with
its head (`compare: true`, with `reuse-base-artifact`). That mode is gone: a
pull request run whose result depended on whether another run had finished could
give a different result when rerun. Remove `compare` and `reuse-base-artifact`
from the step (a workflow that still passes them gets GitHub's usual "Unexpected
input" warning, and they're ignored) and `fetch-depth: 0` from the checkout,
which the Action no longer needs. Review pull requests by
[comparing CI's extractions](#comparing-a-pull-request) with
`projections compare --ci`, or in a viewer. Before and after snapshots and the
comparing comment are gone: snapshots and the comment show the projected commit.
