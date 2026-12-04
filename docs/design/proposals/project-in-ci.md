# Proposal: project, a development verb

Status: **Proposal, for discussion.** Nothing here is implemented yet.

**Build, test, lint, project.** Projecting should be a development verb
alongside building, testing and linting. Whatever we expect of builds and build
breaks, or of tests and test results, we should expect of projections. This note
works out what that means for CI, where the gap between that principle and
today's behaviour is widest.

## Why "project", not "extract"

Extraction is only the first part of what the step does, and naming the verb
after it would undersell the rest:

- **It produces a picture.** A projection run should leave behind what a
  reviewer looks at, not just data: a rendered image of each projection (a PNG,
  as `--png` draws today), attached to the run and available to the pull request
  comment. Whether that's on by default or opt-in is an open question below, but
  it has to be well supported either way.
- **It checks rules.** [Assertions](assertions-proposal.md) and
  [verification](verification-proposal.md) evaluate rules against an extraction.
  That's not extraction, the way linting isn't compiling, but it belongs in the
  same step, the way a linter runs over what the build saw.

So "project" covers the whole step: extract the commit, render it and check the
rules. Extraction stays the word for the first stage.

## The principle

In CI, a test run doesn't set up its own world. It runs on the commit the job
checked out, after the steps that install and build, and it uses whatever those
steps produced. Its baseline is the default branch's last green run, not a fresh
recomputation of the past. When it can't run, the step goes red instead of
quietly producing an approximate answer.

Projecting in CI should behave the same way:

- It runs on **the commit the job checked out**, the same commit the build and
  tests ran on.
- It may read **anything earlier steps produced**: build output, test reports,
  coverage, generated indexes, exported data tables.
- It projects **only that commit**. It doesn't extract a baseline, compare, run
  Git or reach the remote repository. Comparing two runs' results is a separate,
  opt-in step, as comparing test results is the job of whatever displays them.
- It leaves **results someone can read**: the extraction documents and, where
  enabled, pictures.
- A failure is **a failed step**, reported like a build break. A broken rule is
  a failed check, reported like a failing test or a lint error, and rules judge
  this commit's extraction, never a change.

[Local execution](../local-execution.md) already says part of this: "Running
Projections in CI is like running tests in CI: the pipeline sets up the
environment, and the run just uses it." That note was written about dependencies
and toolchains. This one extends it to what the pipeline produces, to what the
step leaves behind, and to pull requests, where today's behaviour doesn't follow
it.

## Where we are today

**Pushes mostly follow the principle.** The Action extracts the pushed commit in
place, so a toolchain extractor sees the job's installed dependencies and build
output.

**Pull requests don't.** `actions/checkout` checks out GitHub's synthetic merge
commit (`refs/pull/<number>/merge`): the pull request applied to the base
branch's current tip. The build and tests run on that commit. The Action,
however, compares the merge base against the pull request head, and neither of
those is on disk. A file-only extractor reads both from Git objects; a toolchain
extractor runs in a temporary copy, and
[build output isn't copied over](../../setup/ci.md#what-a-pull-request-installs).
Nothing the job produced reaches either side of the comparison.

**File-only extractors never see generated files.** Even in place, an extractor
that only reads files sees only files Git tracks and doesn't ignore. Generated
outputs live in ignored directories (`target/`, `build/`, `coverage/`), so the
only way to give them to a projection is to commit them.

That last point surfaced in #349. The `openrewrite-data-tables` docs suggested
having CI generate the tables before Projections runs, which can't work: the
tables are neither committed (so the head's Git objects don't have them) nor
generated for the base at all. Committing generated reports is unidiomatic: they
churn on every run and go stale. Test results, coverage and benchmarks have the
same shape and will hit the same wall.

## Proposed behaviour

### 1. The step projects its own commit, from what's on disk

By default, on pushes and pull requests alike, the projection step projects the
commit the job checked out and nothing else. On a pull request that is GitHub's
merge commit, the commit the build and tests ran on. It extracts in place,
checks rules and uploads the extraction documents as the run's artifact.

It stays pure: it reads what's on disk, runs no Git commands of its own and
assumes no access to the remote repository, which a CI job may well not have.
The revision's identity comes from the CI environment (for example
`GITHUB_SHA`), and which files count is decided by reading the checkout (its
`.gitignore` rules) rather than by asking Git. An extractor the repository
configured may still use Git; that's the repository's choice, not Projections'.

### 2. Comparing is a separate, opt-in step

A comparison pairs two runs' results: a pull request's and its base branch's.
That's a reviewer-facing view, like a pull request's checks page comparing test
results, not part of projecting a commit. It can happen:

- **wherever someone looks**: the hosted site, the editor, an agent's viewer,
  all of which already compare two extractions;
- **in an opt-in Action step** that downloads the base branch's artifact,
  compares the two runs' documents and posts the pull request comment and
  summary (today's behaviour, behind an input). It reads artifacts, not
  repositories, and extracts nothing;
- **in a separate service** that, when a pull request opens or updates, fetches
  the pull request's and the base's artifacts, compares them and comments.

The base side of a comparison is always the base branch's own run, never a
re-extraction. When it has no artifact (its run is still going, failed or has
expired), the comparison says the baseline is unavailable rather than
recomputing one.

Local `projections compare <base>..<head>` is unchanged: a developer comparing
two revisions on their own machine is a different situation from CI.

### 3. Definitions can declare generated inputs

A definition can name files that a build step produces rather than files the
repository tracks, for example:

```json
{
  "generated": ["target/rewrite/datatables/**/*.csv"]
}
```

When a revision is extracted **in place**, those paths are read from the working
tree even if Git ignores them, for file-only and toolchain extractors alike.
Everywhere else (Git objects, a temporary copy) they're absent unless a
[prepare step](../../runner/environments.md) produces them, and the extraction
records them as unavailable rather than treating the projection as empty.

This keeps reproducibility honest. An extraction that used generated inputs says
which ones in its provenance, the way it already records `local-in-place` versus
`local-git-objects`.

Generated files are produced by the pull request's own code, so they're
untrusted data, exactly like the repository's tracked files. Nothing changes
about trust: reading a declared file is not running code.

### 4. Failures are failed steps, broken rules are failed checks

An extractor that fails in CI fails the step, with its error, the way a build
break does. We should revisit the places where we currently degrade quietly,
such as an `approximate` extraction that borrowed another commit's dependencies,
and decide for each whether CI should treat it as a failure, a warning, or an
accepted limitation.

Checking rules is the lint-like part of projecting. Rules judge **one
extraction**: the state of this commit, never a change between two. A rule about
changes passes or fails depending on which pull requests happen to be compared.
If a package may have at most one dependency, two pull requests that each add
one both pass a rule about their own change, and the default branch then breaks
it. A rule about the extraction catches that on the second pull request's merge
commit, and again on the default branch. The rule language itself belongs to the
[assertions](assertions-proposal.md) and
[verification](verification-proposal.md) proposals; this note only fixes where
rules run (in the projection step), what they judge (a single extraction) and
how they report (as a check, separately from extraction failures).

Comparators are unaffected: they explain and classify changes for reviewers
(breaking, additive, compatible), which is presentation, not a pass or fail on
the commit.

### 5. The step can leave a picture

The step can render projections with their real renderers and upload the images
with the run's artifact, so a summary or an opt-in comment can show them without
anyone opening a viewer. On its own, the step draws its own commit; an opt-in
comparison step draws the comparison. The renderer runs in the same sandboxed
frame as everywhere else; the image is a capture, not a new rendering path.

### 6. Old commits are rebuilt, not reconstructed

Extracting an arbitrary old commit locally is like building one: it needs that
commit's environment. [Prepare steps](../../runner/environments.md) are the way
to describe it, and they can regenerate deterministic inputs such as OpenRewrite
tables or SCIP indexes. Results that aren't a function of the commit alone, such
as test results, can't be regenerated faithfully and are simply unavailable for
old commits. That's the slow, explicit path, not the default.

## What changes

- **GitHub Action:** by default, project the checked-out commit in place and
  upload its extraction documents, on pull requests as on pushes, with no Git
  commands of its own and no base extraction. Today's comparison, summary and
  pull request comment move behind an opt-in input that compares against the
  base branch's artifact.
- **CLI runner:** a way to project the checkout without running Git (revision
  from the environment, file selection from the checkout's ignore rules); read
  declared generated inputs in place for every extractor; record them in
  provenance; report them as unavailable elsewhere.
- **Definition schema:** the `generated` field (name to be decided).
- **Extractors that read reports:** `openrewrite-data-tables` and
  `scip-file-references` document generated inputs instead of committed files.
  Future test-results and coverage projections build on the same mechanism.
- **Docs:** [CI setup](../../setup/ci.md) states the principle (build, test,
  lint, project: add Projections after build and test, like a linter; it can use
  their outputs; comparing is opt-in), and
  [local execution](../local-execution.md) links here.

## Open questions

1. **Naming and shape** of the generated-inputs field, and whether it belongs to
   the definition or to an extractor's input.
2. **The verb for checking rules**, the lint-like part of projecting.
3. **Waiting for the base.** When an opt-in comparison finds the base branch's
   run still in progress, should it wait for the artifact (bounded) or report
   the baseline unavailable straight away?
4. **Snapshots and bookmarks** of a pull request's run point at a merge commit
   that GitHub replaces when the base moves. They should probably record the
   pull request and both parents rather than only the merge commit's SHA.
5. **Which degradations become failures** under point 4.
6. **Pictures by default or opt-in**, and their budget: how many projections,
   what size, and whether a large render is cropped, fitted or skipped.
7. **Where rule results show**: as their own check run, in the summary, or as
   annotations on the files the rules point at.
