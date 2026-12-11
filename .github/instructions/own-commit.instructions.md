---
applyTo: 'action.yml,.github/workflows/**,.github/actions/**,packages/integrations/github-action/**,examples/ci/**,docs/setup/ci.md'
---

# A CI job projects only its own commit

When reviewing, flag any change that makes a CI job, the Action or a workflow
read, fetch, check out or extract a commit other than the one it checked out in
order to project or compare it: a `git fetch`, a deeper `fetch-depth`, a
checkout `ref:` of another commit, `projections show` or `compare` of a revision
range or the merge base, a use of the event's base, head or `before` commit, or
downloading another run's artifacts into the job that projects.

Why: the job that built, linted and tested a commit projects that commit,
because projections may depend on that job's build output and environment, and
publishes the extractions as an artifact. The job didn't build or set up any
other commit, so extracting one there could be wrong or fail for reasons
unrelated to the change. Comparing belongs to a separate, event-triggered
consumer that only combines downloaded artifacts (running `projections compare`
on them is fine) and never checks out or extracts another commit either.

Jobs that project nothing, such as CI planning's diff or mutation testing, are
outside this rule. See the [invariant](../../AGENTS.md#invariants) and
[CI and the base side](../../docs/design/local-execution.md#ci-and-the-base-side).
