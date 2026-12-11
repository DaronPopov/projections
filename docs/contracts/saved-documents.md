# Saved extractions and CI artifacts

## Saved extractions

When the runner persists an extraction to disk or an artifact, it wraps the raw
extraction in a saved document with `format: "projections.extraction"` and
`version: 0`:

```json
{
  "format": "projections.extraction", "version": 0,
  "projection": {"id": "...", "title": "...", "renderer": "graph"},
  "extraction": {},
  "provenance": {
    "revision": {"kind": "commit", "ref": "<sha>", "commit": "<sha>", "dirty": false},
    "extractor": {"id": "...", "version": "...", "release": "0.4.0"},
    "definition": {}, "definitionDigest": "sha256:<hex>",
    "configuration": {"declared": ["rewrite.yml"], "files": [{"path": "rewrite.yml", "sha256": "<hex>"}]},
    "reproducibility": "local", "limitations": [], "toolchain": {},
    "execution": {"source": "local-git-objects", "fidelity": "exact", "tree": "<sha>"},
    "generated": {"values": 128, "reused": 126, "sources": ["local"]}
  },
  "digest": "<lowercase sha256 of canonical extraction bytes>"
}
```

Extractors never write provenance themselves—the runner attaches it. Provenance
captures the immutable revision, actual dirty state, extractor metadata,
definition and its digest, reproducibility class, and any limitations. A
built-in extractor's `extractor.version` is its identity version, which changes
whenever a release changes how it writes IDs (see
[structural rules](structural-rules.md#identity-versions)); a command extractor
is `unversioned`.

An extraction the runner ran also records what produced it besides its
definition, so a [comparison](comparisons.md#attribution) can say when that
differs between its sides:

- `extractor.release`, for a built-in extractor, is the Projections release that
  ran it (its package version, so a development build records the release it was
  cut from). A command extractor has none: its code is under its definition's
  `sources`, which the definition digest covers.
- `configuration` holds the [configuration](definitions.md#configuration) globs
  that applied (`declared`, repository-relative and sorted: the definition's own
  and its built-in extractor's) and every file they matched at the revision
  (`files`, in byte order), each with the SHA-256 of its bytes, CRLF line
  endings read as LF so a checkout's line-ending conversion never reads as a
  change. A glob that matches nothing records nothing. Only regular files the
  revision tracks are recorded: not symbolic links (whose bytes would be their
  target's name, and which Windows checkouts leave out), not files a sparse
  checkout left out, and not build outputs, whose digests `execution` records. A
  cached extraction is recorded again when it's reused, and a CI extraction's
  record is taken again for the definition it's compared with.

Extractions saved before Projections recorded these have neither, and an
extraction supplied as extractor output (`--from`, `--before-extraction` with
`-p`) has neither either: what produced it is unknown, never taken for a
difference. Like every field added to a saved extraction within v0, these make
its documents unreadable to CLIs and viewers released before them, which reject
fields they don't know: read new CI artifacts with a CLI at least as new as the
Action that produced them. When the runner executes an extractor, it also
records `execution` to describe how that run happened:

- `source` records where the extraction came from (`local-in-place`,
  `local-git-objects`, `local-workspace`, `local-materialized`, or `ci` when
  supplied by a verified CI artifact).
- `fidelity` indicates how faithfully the revision was observed: `exact`,
  `approximate` (when a toolchain borrowed dependencies installed for different
  lockfiles), or `stale` (when the working tree changed while the extractor
  ran).
- Additional execution details include the `determinism` class, `environment`
  fingerprint (a hash of the Projections version, `PATH`, and granted
  environment values), UTC timestamp (`at`), examined Git `tree`, workspace
  `strategy`, `prepared` environment steps, and enforced `scope`.

An extraction sourced from a CI artifact carries
`ci: {repository, run, workflow?, authentication?}`. Just like a test result,
the run published by the repository's own CI serves as the commit's official
extraction even if a local rerun might differ. It is marked `official: true`
only when the run was authenticated—either via `authentication` set to
`download` (when `--ci` fetched it from a run GitHub's API confirmed as the
repository's own Projections workflow, never a fork's) or `attestation` (when an
imported artifact's attestation named such a run; see
[CI artifacts as a source](../runner/caches.md#ci-artifacts-as-a-source)). An
imported artifact with no authentication is marked `official: false`. Hosts
label extractions as _From CI_, _Imported_, _Local_, _Approximate_, or _Stale_,
and show the official run for a commit by default. Keep in mind that these
fields only describe how the writing CLI obtained the document—a saved
document's own claims prove nothing to a reader.

A working-tree extraction records its base commit alongside
`ref: "working-tree"`. If an extraction contains
[generated values](extractions.md#generated-values), provenance also includes
`generated`: the total count of concrete generated values (`values`), how many
matched an existing key and value in the generation store (`reused`), and which
stores supplied them (`sources`: `local`, or `ci` for values harvested from a CI
artifact). Never persist temporary root paths, credentials, or forwarded
environment values.

Claims inside saved documents never grant trust. CI publishes saved documents in
a single envelope format, the [CI artifact](#ci-artifacts).

## CI artifacts

The GitHub Action uploads an Actions artifact named `projections` with the
extractions of the one commit its run projected: `projections.artifact.json`
(`format: "projections.artifact"`, `version: 0`,
[schema](../../packages/schemas/schemas/artifact/v0.json)) at its root and one
saved document per projection at `projections/<id>.json`:

```json
{
  "format": "projections.artifact", "version": 0, "protocolVersion": 0,
  "producer": {"cli": "projections 0.1.0", "action": "githubnext/projections@v0"},
  "repository": {"provider": "github", "id": 123, "owner": "octo-org", "name": "delivery"},
  "run": {"id": 456, "attempt": 1},
  "subject": {"kind": "pull-request", "number": 42, "base": "<sha>", "head": "<sha>", "revision": "<sha>"},
  "trust": false,
  "projections": [
    {"id": "dependencies", "status": "extracted", "path": "projections/dependencies.json", "sha256": "<hex>"},
    {"id": "test-api-usage", "status": "not-produced", "diagnostics": [{"severity": "error", "code": "BUILD_OUTPUTS_UNAVAILABLE", "path": "", "message": "..."}]},
    {"id": "flags", "status": "error", "title": "Feature flags", "diagnostics": [{"severity": "error", "code": "TRUST_REQUIRED", "path": "", "message": "..."}]}
  ]
}
```

A projection with [structural rules](structural-rules.md) also has its
verification document beside its extraction, at
`projections/<id>.verification.json`, and its entry records it:
`"verification": {"path": "projections/<id>.verification.json", "sha256": "<hex>", "enforcement": "pass"}`,
or `{"enforcement": "fail", "diagnostics": [...]}` when its rules couldn't be
enforced.

For a push event, `subject` is
`{"kind": "push", "ref": "refs/heads/main", "revision": "<sha>"}`. A pull
request run's `subject` records the commit the job checked out, GitHub's merge
commit, as `revision`, with the pull request's `base` and `head` as the event
reported them, as in the example above. Each projection entry is either a saved
extraction of `revision` or a projection without a document:

- `extracted`: `{id, status, path, sha256, notices?, verification?}`, the
  projected commit's saved extraction. `sha256` hashes the document file's
  bytes.
- `not-produced`: `{id, status, title?, diagnostics, notices?}`, a projection
  whose declared [build outputs](../runner/execution.md#build-outputs) weren't
  in the checkout because nothing in the job produced them (diagnostic
  `BUILD_OUTPUTS_UNAVAILABLE`, naming the globs). It doesn't fail the run.
- `error`: the same shape, a projection whose extractor failed, with bounded
  diagnostics.

CI artifacts hold no comparisons: the Action never compares. Consumers compare
saved extractions, joining the artifacts of the separate runs that projected
each side (see
[CI artifacts as a source](../runner/caches.md#ci-artifacts-as-a-source)), and
read a side's status from its manifest, so they can tell a side CI hasn't
produced yet from one that has changed. Values marked
[`volatile`](extractions.md#volatile-data) are compared within their tolerances,
so separately produced extractions of the same code don't differ by noise.

Earlier artifacts could also record a comparison (`subject` with `mergeBase` and
`definition`, and statuses `changed`, `unchanged`, `head-only` and `base-only`).
Version 0 of the schema no longer describes them, but consumers still accept
their documents: the CLI reads both sides of an older artifact's saved
comparison as extractions of those commits. Artifacts hold at most 60
projections and 320 MiB per document.

A hosted view only accepts an artifact after GitHub independently verifies every
part of its identity:

- The artifact belongs to the latest successful run of the expected event for
  the exact head commit in the same repository, and that run's head repository
  is also the same repository—never a fork (since a fork's pull request runs the
  fork's own workflow files and could upload arbitrary content).
- The run executed the Projections workflow—a workflow file in the repository
  whose content on the default branch uses `githubnext/projections` (matching
  [`--ci`](../runner/caches.md#ci-artifacts-as-a-source), without its per-user
  `ciWorkflows`).
- The manifest matches that repository, run, pull request number, and head (or
  pushed) commit. For a pull request, `revision` is a merge commit whose second
  parent is `head`.
- Every file in the archive is listed in the manifest with a matching SHA-256,
  and no unlisted files are present.
- Every document passes the shared loader (which recomputes extraction digests)
  and describes the manifest's exact clean commit.

Any envelope mismatch—an invalid archive, a mismatched manifest repository, run
or subject, duplicate IDs or paths, or an unlisted file—rejects the entire
artifact. A per-document failure (a bad file SHA-256, loader error, or
mismatched commit) only marks that single projection as unverified, listing it
without its document while still displaying the rest. Projections recorded as
`not-produced` or `error` are listed with their status and diagnostics. Hosted
views never run extractors or load artifact-supplied code, and they authorize
the signed-in user on every read.

When the Action's `snapshots` input is enabled, PNG snapshots are uploaded to a
separate artifact named `projections-snapshots` (`<artifact-name>-snapshots`),
never mixed into `projections` (which must contain only the files listed in its
manifest). Its `snapshots.json` (`format: "projections.snapshots"`,
`version: 0`) repeats the manifest's `subject` and lists each image as
`{"id", "theme": "light" | "dark", "path", "sha256", "notes"?}`, alongside any
`skipped` and `failed` projections. `notes` lists what the CLI noted while
drawing the image as `{"severity": "note" | "warning", "message"}`, such as a
warning that it scaled a wide projection down until its text may be too small to
read; the run shows each warning too. Snapshot artifacts are purely
informational; hosted views do not read them.
