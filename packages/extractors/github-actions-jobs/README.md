---
description: "A GitHub Actions workflow's triggers, jobs, needs and matrix runs (dag/v0)"
---

# GitHub Actions jobs — `dag/v0`

`github-actions-jobs` captures what a GitHub Actions workflow **declares**: a
`trigger` entity for what starts it, one `job` entity per job, a `triggers`
relationship from the trigger to each job with no prerequisites, and a
`precedes` relationship from each job to every job that `needs` it.

```json
{
  "id": "ci-jobs",
  "extractor": "github-actions-jobs",
  "renderer": "github-actions",
  "inputs": { "workflowPath": ".github/workflows/ci.yml" }
}
```

- `workflowPath` (required): repository-relative path to the workflow file.

Reading the workflow executes nothing and requires no trust. Entity IDs come
from the workflow's job keys (`job:<id>`), so changing a job's `name` modifies
the job, whereas renaming its key replaces it. `needs` accepts either a single
job or a list. Each job is labeled with its `name`, or with its key when its
name contains expressions.

## Data

- **Trigger (`trigger:on`)**, labeled with its events, stores the workflow's
  `name` and `events`. Each event is `{event, filters}`, where each filter is
  `{key, values}` (`branches`, `paths-ignore`, `types`, a schedule's `cron`, a
  dispatch's `inputs`…).
- **Jobs** store what each job declares: `name`, `runsOn` and `runnerGroup`,
  `timeoutMinutes`, `if`, `environment`, `container`, `services`, `uses` (for a
  reusable workflow call), `steps` (`actions`, each `{action, ref, count}`, plus
  `run` for how many steps run a command and `total`), and `matrix`.
- **`matrix`** stores the strategy's `dimensions` (`{key, values}` or
  `{key, expression}`), `include`, `exclude`, `failFast`, `maxParallel`, `named`
  (the matrix keys used in the job's name, in order), and `runs` expanded
  following GitHub Actions rules. Each run has its `values`, its `name` and
  `runsOn` with every `${{ matrix.<key> }}` filled in, and `added` when an
  `include` entry creates a standalone run. A matrix defined as an expression
  keeps it under `expression` rather than expanding, and one that would start
  more than 256 runs (GitHub's limit) sets `exceeds` and lists no runs. If an
  `include` or `exclude` entry sets a matrix dimension with an expression (like
  `os: ${{ inputs.os }}`), it can't be matched until the workflow runs, so the
  matrix records that entry under `unresolved` (for example,
  `include: os: ${{ inputs.os }}`) and includes no runs.

Only matrix values are evaluated (src/expression.rs): a property missing from a
run evaluates to empty, matching run-time behavior, while any other expression
(another context, an operator, a function, or an object value) stays as written.
Shell commands from steps, environment values, and secrets are not copied into
the extraction.

Rather than guessing, extraction fails on malformed YAML, duplicate keys, a
missing or empty `jobs` mapping, `needs` references to an undeclared job or an
expression, and `needs` cycles, reported as a path such as
`build → test → build`.

`tests/fixtures` contains two before-and-after pairs with golden extractions
(rewritten with `PROJECTIONS_UPDATE_GOLDEN=1`): a build matrix narrowed to one
runtime and a release pipeline that gains a signing job. The
[`github-actions` renderer](../../renderers/github-actions/README.md) uses these
same fixtures for its scenarios and tests.

If you need an evaluated pipeline (for another CI system or for what actually
ran), write a custom extractor that emits `dag/v0` jobs and `precedes`
relationships.
