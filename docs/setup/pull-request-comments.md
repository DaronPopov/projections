# Pull request comments

A pull request's projection changes, shown on the pull request itself: a small
`workflow_run` workflow that calls this repository's reusable workflow keeps one
comment with light and dark images of each projection the pull request changes.
[Add Projections to CI](ci.md#pull-request-comments) has the workflow to add;
this page covers how it works.

## How it works

It compares, as [Comparing a pull request](ci.md#comparing-a-pull-request) does,
the pull request run's artifact (its merge commit) with the artifact of the base
branch's push run for the commit that merge commit merges into, its first
parent. So the workflow that runs the Action must run on `push` to the base
branch as well as on `pull_request`, as [the step](ci.md#the-step) does. Nothing
here extracts anything: each CI run projects only its own commit, in the job
that built it, and this only compares what those runs uploaded.

The reusable workflow runs three jobs, each with only the permissions it needs:

1. **Resolve** (`actions: read`) finds the two runs' artifacts, checks that each
   manifest names the run, repository and commits it should, skips a run whose
   pull request has since moved on, and installs the CLI release that produced
   the newer artifact.
2. **Render** (no token) compares each projection's two saved extractions with
   `projections compare --before-extraction … --after-extraction …`, and draws
   each one the pull request changes or adds with its real renderer in Chrome's
   sandbox. It uploads the images, the comparisons and an index as the
   `projections-pull-request` artifact.
3. **Publish** (`contents: write`, `pull-requests: write`) commits the images to
   `projections-snapshots` under `pull/<number>/compare/` (created without
   history when missing; never the base or default branch) and creates or
   updates the one comment, pinned to that commit. When the pull request changes
   no projection, it deletes the comment. Without `contents: write`, or with
   `snapshots-branch: ''`, the comment links the artifact instead.

## Inputs

| Input              | Default                 | Description                                                                                                         |
| ------------------ | ----------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `artifact-name`    | `projections`           | The artifact the Action uploads (its `artifact-name`).                                                              |
| `snapshots-branch` | `projections-snapshots` | The dedicated branch the images are committed to, under `pull/<number>/compare/`. Empty links the artifact instead. |
| `head-renderers`   | `false`                 | Draw a custom renderer the pull request changes with the pull request's own bundle rather than the base branch's.   |
| `retention-days`   | `0`                     | Days to keep the `projections-pull-request` artifact (0 uses the repository default).                               |

## What the comment shows

What the comment shows, and when:

- **A changed projection** shows how many items it adds, removes and modifies,
  its diff image (switching to dark with the reader's theme), and the CLI's list
  of its changes. A projection the pull request adds is drawn at the head;
  removed, failed and unchanged ones are listed in a table.
- **A projection whose definition the pull request changes** can't be compared,
  because its two extractions came from different definitions; the comment says
  so and shows the head alone. `projections compare` on your machine compares
  it, extracting both sides with one definition.
- **A base not projected yet** (its push run hasn't finished, or never uploaded
  an artifact) is said so: the comparison never extracts it. The comment updates
  when the pull request's workflow next completes.
- **Different CLI releases** on the two sides are compared with the newer one,
  with a note.
- **Custom renderers.** The Action puts each custom renderer's built bundle in
  the artifact (see the
  [artifact contract](../contracts/saved-documents.md#ci-artifacts)), so the
  comparison draws with it without checking anything out. It draws with the base
  branch's bundle, which is merged code; when the pull request changes the
  renderer, the comment says so, and `head-renderers: true` draws with the pull
  request's instead, still in the browser's sandbox in the job that has no
  token. A renderer that wasn't built in the run is drawn with the built-in
  renderer for its schema.

## Security and races

A `workflow_run` workflow always runs from the default branch, with the base
repository's token, so the pull request can't change it, and pull requests from
forks get the comment too. Their artifacts are read as untrusted data: checked
against the runs GitHub reports, and only ever compared and drawn. The
concurrency group cancels a superseded comparison of the same branch, and the
publish job skips a run its pull request has moved on from, so runs don't race
on the comment. The workflow fetches its own scripts at the commit you call it
at (`@v0`, a release tag or a commit SHA).
