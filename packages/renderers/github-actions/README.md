---
description: "Built-in GitHub Actions renderer: a workflow's triggers, its jobs and their needs, and each matrix as a grid of runs"
---

# GitHub Actions renderer

`@githubnext/projections-renderer-github-actions` renders a GitHub Actions
workflow—or a comparison of two revisions—from the `dag/v0` extraction produced
by the [`github-actions-jobs`](../../extractors/github-actions-jobs/README.md)
extractor. It handles the `github-actions` renderer name in definitions and is
built on the [renderer kit](../kit/README.md), arranging the kit's cards and
change regions in its layered graph layout.

## What it shows

- **Start card.** Shows the workflow's name and lists each trigger event
  (`push`, `pull_request`, `schedule`, `workflow_dispatch`…) alongside readable
  filters (`branches main nightly`, `not paths .github`). Arrows connect it to
  every job that has no prerequisites.
- **Job cards.** Laid out in the order defined by `needs`, so jobs with no
  ordering dependencies sit side by side beneath the start card. Each card shows
  the job's kind (a job, a matrix job, or a reusable workflow call) above its
  name. Below the name, a muted line gives the matrix's run count, any
  non-default policy (`fail-fast off`, `at most 2 at once`), and the timeout.
  The job's facts follow as plain text in one list with a shared column of
  names: the called reusable workflow, runner, steps (each action used, with its
  version and step count, `actions/setup-dotnet@v5 ×2`, followed by how many
  steps run a command), the values every run shares, the run name pattern when
  the job's name interpolates matrix values (`Build on os`), `if:` condition,
  environment, container, and services.
- **Matrix grid.** Varying dimensions form the grid axes. The runner's dimension
  runs down the rows, or the dimension with the most values otherwise; the next
  runs across the columns, and any additional dimensions produce one grid per
  combination of their values. If there is only one dimension and it isn't the
  runner, its values run across the top with one row of runs underneath
  (`node 22 24`). Dimension names appear as words and their values in monospace.
  Each cell represents one run, showing only a small mark or the values its row
  and column don't already name, with its evaluated name on hover. Combinations
  removed by `exclude` appear as hatched gaps, and standalone runs added by
  `include` are listed after the grid, wrapping at the width of the job's facts
  so a matrix that lists every run by `include` stays readable.
- **Runtime expressions.** Expressions that can only be evaluated at run time
  stay as written in muted monospace. A matrix built with `fromJSON`, a `needs`
  output, or an `if:` condition is shown verbatim rather than guessed.
- **Summary bar.** Reports jobs and needs in the host's summary bar, plus the
  runs those jobs start whenever a matrix results in more than one run per job
  (`2 jobs · 7 runs`).

## Comparisons

Supports Diff (the default) and Side by side. In Diff mode, added jobs, needs,
events, filters, actions, and runs are highlighted, while removed ones are
struck through or dashed in the removed color. Dashed means removed and nothing
else. A value that changes in place reads old → new. Matrix axes combine the
values from both revisions, so adding or removing dimension values reads as
rows, columns, or grids appearing or disappearing, with each run matched by its
position in the grid (`18 runs → 6 runs`). Jobs that share every need and
dependant wrap together in their layer, two or more of them, so a workflow of
many parallel jobs is narrower. In a comparison, each layer of jobs lists its
changed jobs first, and the diff opens on them, so a wide workflow's changes are
in view rather than past its edge. In Side by side mode, each pane renders its
own revision and tints what differs from the other side when the host's change
highlighting is on.

## Development

```sh
npm run tools -- build packages/renderers/github-actions
npm run tools -- test packages/renderers/github-actions                                   # grid, model, cards and summary
npm run tools -- test packages/renderers/github-actions --browser chromium-desktop        # layout and diff in the real frame
```

[`scenarios.json`](scenarios.json) defines four gallery scenarios from the
extractor's fixtures: a build matrix narrowed to one runtime, a release pipeline
that adds a signing job, a short delivery workflow that updates its Node.js test
versions and adds a deploy job, and a single revision of a build-and-test
workflow.
