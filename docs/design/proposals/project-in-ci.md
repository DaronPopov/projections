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
  reviewer looks at, not just data: a rendered image of each projection that
  changed (a PNG, as `--png` draws today), attached to the run and available to
  the pull request comment. Whether that's on by default or opt-in is an open
  question below, but it has to be well supported either way.
- **It checks rules.** [Assertions](assertions-proposal.md) and
  [verification](verification-proposal.md) evaluate rules against an extraction
  or a comparison. That's not extraction, the way linting isn't compiling, but
  it belongs in the same step, the way a linter runs over what the build saw.

So "project" covers the whole step: extract each revision, compare them, render
the result and check the rules. Extraction stays the word for the first stage.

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
- Its baseline is **the default branch's own run**, reused rather than
  recomputed.
- It leaves **results a reviewer can read**: the comparison documents and, for
  each changed projection, its picture.
- A failure is **a failed step**, reported like a build break; a broken rule is
  a failed check, reported like a failing test or a lint error.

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

### 1. A pull request run compares the base tip with the merge commit

On `pull_request` events, the Action compares the merge commit's first parent
(the base branch tip it was built against) with the merge commit itself, instead
of the merge base with the head.

|                                             | Base tip → merge commit (proposed)               | Merge base → head (today)    |
| ------------------------------------------- | ------------------------------------------------ | ---------------------------- |
| Head side is the commit CI built and tested | Yes, extracted in place                          | No                           |
| Head side can read the job's outputs        | Yes                                              | No                           |
| Base side has a CI artifact                 | The base tip's push run                          | The merge base's push run    |
| Shows interactions with newer base commits  | Yes                                              | No                           |
| Matches history after merging               | Yes: a squash or merge commit against its parent | Only if the base didn't move |
| Matches GitHub's Files changed tab          | Only if the base didn't move                     | Yes                          |
| Stable while the base branch moves          | No                                               | Yes                          |

The two give identical results whenever the branch is up to date with its base.
When they differ, the proposed comparison is the one that says what will land,
which is also what the build and tests are judging. Its instability is the same
instability test results already have: rerunning a pull request's checks after
the base moves can change them.

The summary says what was compared in those terms, for example "#123 merged into
`main` at `abc1234`".

Local `projections compare <base>..<head>` keeps today's merge-base semantics.
Locally there's no merge commit, and comparing what a branch changed is the
natural question.

### 2. Definitions can declare generated inputs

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
which ones, and where they came from, in its provenance, the way it already
records `local-in-place` versus `local-git-objects`.

Generated files are produced by the pull request's own code, so they're
untrusted data, exactly like the repository's tracked files. Nothing changes
about trust: reading a declared file is not running code.

### 3. The base side comes from the base branch's own run

The base tip normally has a CI artifact from its own push run, extracted in
place with that run's outputs. The Action reuses it, as it reuses the merge
base's artifact today.

When the base tip has no artifact yet (its run is still going, failed, or has
expired), the Action extracts it in a temporary copy. Projections that declare
generated inputs then report the base side as unavailable, naming the missing
inputs, rather than comparing against an empty or approximate baseline.

### 4. Failures are failed steps, broken rules are failed checks

An extractor that fails in CI fails the step, with its error, the way a build
break does. We should revisit the places where we currently degrade quietly,
such as an `approximate` extraction that borrowed another commit's dependencies,
and decide for each whether CI should treat it as a failure, a warning, or an
accepted limitation.

Whether a projection's _result_ can fail a pull request, as a failing test does,
belongs to the [assertions](assertions-proposal.md) and
[verification](verification-proposal.md) proposals. This note only covers the
extraction itself.

### 5. The step leaves a picture

Alongside the comparison documents, the Action renders each changed projection
with its real renderer and uploads the image with the run's artifact, so the
pull request comment and the job summary can show it without anyone opening a
viewer. The renderer runs in the same sandboxed frame as everywhere else; the
image is a capture, not a new rendering path.

### 6. Old commits are rebuilt, not reconstructed

Extracting an arbitrary old commit locally is like building one: it needs that
commit's environment. [Prepare steps](../../runner/environments.md) are the way
to describe it, and they can regenerate deterministic inputs such as OpenRewrite
tables or SCIP indexes. Results that aren't a function of the commit alone, such
as test results, can't be regenerated faithfully and are simply unavailable for
old commits. That's the slow, explicit path, not the default.

## What changes

- **GitHub Action:** on `pull_request`, compare the merge commit's first parent
  with the merge commit, extracting the merge commit in place. Reword the
  summary and comment. Render changed projections to images and attach them.
- **CLI runner:** read declared generated inputs in place for every extractor;
  record them in provenance; report them as unavailable elsewhere.
- **Definition schema:** the `generated` field (name to be decided).
- **Extractors that read reports:** `openrewrite-data-tables` and
  `scip-file-references` document generated inputs instead of committed files.
  Future test-results and coverage projections build on the same mechanism.
- **Docs:** [CI setup](../../setup/ci.md) states the principle (build, test,
  lint, project: add Projections after build and test, like a linter; it can use
  their outputs), and [local execution](../local-execution.md) links here.

## Open questions

1. **Naming and shape** of the generated-inputs field, and whether it belongs to
   the definition or to an extractor's input.
2. **Pull request runs without a merge commit.** `pull_request` workflows don't
   run on conflicting pull requests, so this should be rare, but workflows that
   check out the head explicitly need a defined behaviour: extract the
   checked-out commit in place and compare it with its merge base, as today.
3. **Waiting for the base.** When the base tip's run is still in progress,
   should the Action wait for its artifact (bounded), or extract the base in a
   temporary copy straight away?
4. **Snapshots and bookmarks** that point at a merge commit point at a synthetic
   commit that GitHub replaces when the base moves. They should probably record
   the pull request and both parents rather than only the merge commit's SHA.
5. **Which degradations become failures** under point 4.
6. **Pictures by default or opt-in**, and their budget: how many projections,
   what size, and whether a large render is cropped, fitted or skipped.
7. **Where rule results show**: as their own check run, in the summary, or as
   annotations on the files the rules point at.
