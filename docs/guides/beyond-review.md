# Beyond change review

Fundamentally, Projections is a technology for representing and reasoning over
the structure of a system. That makes it powerful for visually reviewing changes
to a system, but it also enables a wide variety of other use cases.

A projection turns a repository into a model of one aspect of the system it
builds: its services and how they connect, its database schema, its public API,
its dependency graph, its CI pipeline, its security policy. An extractor builds
that model from the code, a comparator says what changed between two models, and
a renderer draws them (see [How Projections works](how-it-works.md)). Reviewing
a pull request is one way to use those models. This page describes others.

This page is for anyone who wants the broadest picture of where Projections can
go, whether or not it's built yet. Some of what follows works today, some is
partly implemented, and some is future direction. Each section says which:

- **Available today**: works with the current CLI, viewer and agent tools.
- **Partly available**: some of it works today, and the section says which part.
- **Exploring**: ideas we think the model makes possible, not yet designed.

## Understand a system as it stands

_Available today._

`projections show` extracts and draws a projection for a single revision, with
no comparison involved:

```sh
projections show -p architecture            # the working tree
projections show v0.3.0 -p database --png schema.png
```

A picture of one revision answers questions people otherwise answer by reading
code or asking around:

- **Onboarding.** A newcomer can see a repository's services, their dependencies
  and the routes they serve before reading any of it, and open any item for its
  details.
- **Architecture documentation that keeps up.** Diagrams drawn by hand drift
  from the code. A projection is extracted from the code each time it's drawn,
  so a `--png` in your docs or wiki can be regenerated from any commit, or on
  every merge in CI.
- **Auditing what's there.** A projection of feature flags, permissions,
  workflow secrets or runtime policies is an inventory you can review without
  touching a pull request.

## Plan the system you want to build

_Partly available today: you can draft, draw and compare a planned extraction
with the commands below. A dedicated planning workflow is exploring._

An extraction describes a system, and nothing says it has to describe one that
exists yet. A person, a team or an agent can write the extraction for the system
they intend to build, before writing the code, and use it as the plan.

For a new system, the planned extraction is the whole design: its services,
schema, API or pipeline, in the same model the projection will later extract
from the code. For a change to an existing system, start from the current
extraction, edit it into the state you want, and compare the two:

```sh
projections show -p services --output current.extraction.json
cp current.extraction.json planned.extraction.json  # edit into the plan
projections compare -p services --before-extraction current.extraction.json \
  --after-extraction planned.extraction.json --png plan.png
```

The comparison is the proposed change, drawn like any pull request's, before any
code exists. Reviewers can agree on the structure first, and an agent can be
handed the picture and the planned extraction as its target, which is more
precise than a written description.

The plan is also how you know the work is done. Once the code is written, its
real extraction should match the plan:

```sh
projections show -p services --output built.extraction.json
projections compare -p services --before-extraction planned.extraction.json \
  --after-extraction built.extraction.json
```

A comparison with no changes means the system that was built has the structure
that was planned. Any remaining change is either unfinished work or a deliberate
departure from the plan, and it's visible either way.

## Give coding agents a view of the system

_Available today; checking work against the model is up to the agent's own
prompting for now._

Agents change code faster than people can read it, and they work from text. A
projection gives an agent the same structured view a person gets:

- `projections mcp` serves the [agent tools](../runner/agent-tools.md) to any
  Model Context Protocol client (VS Code registers the same tools). An agent can
  list a repository's projections, compare revisions, and get each change as
  concise, structured facts rather than raw diffs.
- The agent can check its own work against the model: after a refactor, did the
  dependency graph change only where it meant to? Did the public API stay the
  same? Did a new route get the middleware the others have?
- With `open_projection`, an agent shows the person the projection it's working
  from, in the viewer or a VS Code tab, and with `current_view` it can see what
  the person selected. The person and the agent look at the same picture.

## Enforce the structure you intend

_Available today._

Most codebases have structural rules that live only in people's heads or in a
design doc: the web layer never imports the database driver, every endpoint
requires authentication, no package depends on an internal one. An extraction is
already a precise model of that structure, so it is a natural thing to check
those rules against.

Structural verification lets a repository write rules over its extractions in
`.github/projections/<id>/rules.yaml`, record justified exceptions next to them,
test the rules, and enforce them with `projections enforce` and in CI like any
other check. The viewer marks the items that break a rule, and the GitHub Action
can annotate violations or send them to code scanning. Rules judge a single
revision, so they hold for the system as a whole, not only for what one pull
request touched. See the
[structural verification guide](structural-verification.md) to write your first
rule.

## See how a system evolved

_Available today for any two revisions. A timeline across many releases is
exploring._

`compare` takes any two revisions, not only a pull request's base and head:

```sh
projections compare v0.2.0..v0.3.0 -p dependencies
projections compare main~200..main -p database --png schema-changes.png
```

Comparing releases shows what a release changed in a system's structure: useful
for release notes, migration guides, upgrade reviews, and understanding a
codebase you're inheriting. `projections explore --sweep` runs projections
across a repository's recent changes and reports how often each one showed a
change, a quick read on where a system is actively evolving.

## Communicate about a system

_Available today._

A projection is a shared, accurate picture, which makes it useful wherever
people discuss a system:

- **Design discussions.** Compare a branch that sketches a proposed change with
  `main` to show its structural effect before anyone reviews code.
- **Incident reviews.** Show the services, routes or policies involved as they
  were at the commit that shipped, beside the fix.
- **Security and compliance.** Projections of permissions, policies, CI
  workflows and dependencies give reviewers who don't read the code a view they
  can sign off on.

Every view can be exported with `--png`, and the viewer, the VS Code extension
and the GitHub Action all draw the same projection the same way.

## Further out

_Exploring._

Because a projection is a model rather than a picture, more becomes possible:

- **Asking questions of the model.** Which services can reach the payments
  database? What would removing this package break? Queries across one or more
  projections, answered from extractions instead of by searching code.
- **Many repositories at once.** The same projection across an organization's
  repositories, to see how services, APIs and dependencies connect beyond any
  one codebase.
- **Timelines.** A system's structure across many releases at once, with the
  changes that shaped it along the way.

## Where to go next

- [How Projections works](how-it-works.md): extractors, comparators and
  renderers, trust and determinism.
- [Quick start](../setup/quick-start.md): try projections on your own
  repository.
- [Agent tools](../runner/agent-tools.md): what agents can do with projections.
- [Write your first extractor](first-extractor.md): model something only your
  codebase has.
