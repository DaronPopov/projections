# Proposal: structural verification

Status: **implemented**, phases 2 to 5 of the [plan](#plan), with the deviations
and what remains listed under [Implementation notes](#implementation-notes).
[Structural verification](../../guides/structural-verification.md) is the guide
and [structural rules](../../contracts/structural-rules.md) the reference. This
document lays out the premise, boundaries and phased plan for writing rules over
extractions and having the projection step enforce them. It absorbs the shelved
[assertions proposal](assertions-proposal.md).

**Decided.** These names are settled, and the rest of this document uses them:

- The rule bodies are `never`, `only`, `values`, `must`, `no-cycles` and
  `same-value` (formerly `require`, `cycles` and `one-value` for the third,
  fifth and sixth).
- An exception names its violation with the keys of the rule's body: `from` and
  `to` for relationship rules, `entity`, `field` and `value` for field rules,
  and `members` for `no-cycles`. The schema checks that each entry uses its
  body's keys (see [Exceptions](#exceptions)).
- The relationships `only` judges are its `scope`, separate from what it
  `allow`s.
- A rule's result is its `outcome` (`pass`, `violation`, `inconclusive` or
  `error`). What that means in CI, for each rule and for the whole document, is
  its `enforcement` (`pass`, `warn` or `fail`).
- The rule tests format is `projections.rule-tests`.

An extraction is a deterministic, schema-typed model of a system at a single
revision, so you can do more than look at it. You can write rules about it:

- "`@acme/ui` never depends on `@acme/db`, directly or transitively."
- "Every scoped service in `payments` is resolved through an interface."
- "No package in the web tier depends on a storage package except through
  `@acme/data-access`."
- "Every Tetragon policy in enforcing mode has an `owner` label."

Each rule is true or false of one revision, whether or not a pull request
touched the files involved.

## Structural verification

**Structural verification** is checking the shape a system assembles into. It
sits beside the two disciplines teams already know:

- **Empirical verification** (tests) runs code and observes what it does.
- **Formal verification** (proofs) shows mathematically that code meets a
  specification.
- **Structural verification** inspects a model of what the system is made of and
  how the parts connect, and judges that model against rules.

The term is borrowed from chip design, where design rule checks and
layout-versus-schematic comparisons judge a layout's structure before anything
is fabricated.

### Vocabulary

- You write **rules**.
- The projection step **enforces** them against an extraction.
- What enforcement finds are **violations**.
- A rule's **enforcement level** says what a violation does: a **required** rule
  fails the step, and an **advisory** rule reports without failing it.
- An **exception** records a known violation, with a reason, so that it is
  reported without failing the step.

Other words are taken or misleading. "Assertion" suggests stopping execution.
`projections check` already tests a projection end to end, and validation is
schema validation. "Verification" names the discipline, not what a rule does.
"Lint" and "review" describe neighboring activities, not this one.

## What it is, and isn't

- **Not test automation.** Tests exercise _behavior_ by running code paths and
  observing outputs. Enforcing rules evaluates them over an extracted model
  without executing any repository code.
- **Not static analysis of source.** Rules inspect the extracted model rather
  than raw syntax, so the same rule works whether the model came from a parser,
  a compiler API or an assembled container.
- **Not formal verification.** There are no formal semantics or mathematical
  proofs; a verdict is only as strong as the underlying model (see
  [Soundness](#soundness-completeness-and-scope)).
- **Not a judgment of a change.** Rules judge one extraction (see
  [Rules judge one extraction](#rules-judge-one-extraction)).

Extraction itself can still run code. DI extractors build the real container,
`efcore-schema` runs application startup, `spring-di` builds the application
context, and `terraform-infrastructure` runs `terraform plan`. That execution is
just _assembly_: bootstrapping the system far enough to inspect its structure,
then stopping. Enforcement inherits whatever that assembly observed, including
its dependence on execution inputs.

### Prior art

Architecture conformance tools and "architectural fitness functions" are well
established: dependency-cruiser, Nx module boundaries, eslint-plugin-boundaries,
ArchUnit, import-linter, deptrac and jQAssistant. The closest relative is
**policy as code over structured models**, such as OPA/Conftest judging
Terraform plans. Each of those tools, however, is tied to one ecosystem or one
model format. In hardware, design rule checks play the same role for chip
layouts.

## Rules judge one extraction

| Part       | Judges                     | Example                                 |
| ---------- | -------------------------- | --------------------------------------- |
| Extractor  | Nothing: produces facts    | `npm-package` entities and dependencies |
| Rules      | One extraction             | "This is never allowed."                |
| Comparator | Nothing: explains a change | "This change introduces that."          |
| Renderer   | Nothing: shows either      | A graph, a schema, a table              |

The extractor gathers facts about one revision, rules say whether those facts
obey the team's constraints, the comparator explains what changed between two
revisions, and the renderer draws either.

A rule never judges a comparison or a change. A rule about a change passes or
fails depending on which two revisions happen to be compared. Suppose a package
may have at most one dependency. Two pull requests each add one. A rule about
each pull request's own change passes both, and the default branch then has two.
A rule about the extraction catches it on the default branch, and before merge
on the second pull request's merge commit if that pull request's checks run
after the first one merges (a required up-to-date branch or a merge queue).

"Ratchet" rules, which flag only the violations a change introduces, judge a
state constraint too, but their verdict still depends on a baseline. Compared
against the updated base, the second pull request above introduces a violation;
compared against the base it branched from, it doesn't. And once a violation
reaches the default branch, it is pre-existing in every later comparison, so no
ratchet reports it again. This proposal keeps the verdict on one extraction and
handles existing violations with recorded exceptions instead (see
[Exceptions](#exceptions)).

Comparators keep explaining and classifying changes for reviewers: breaking,
additive, compatible. That is presentation, never a pass or fail. A breaking
change is sometimes intentional, so counting breaking changes is not a gate
either.

### Enforced in the projection step

Rules are enforced in the projection step: build, test, lint, project. The
companion proposal,
[project, a development verb](https://github.com/githubnext/projections/pull/365),
describes that step. It projects the commit the job checked out and only that
commit; on a pull request that is GitHub's merge commit, which is what lets a
rule about the extraction catch the example above before merge. The step
produces that commit's extractions and verifies them; it never compares, so its
verdict depends on no other run. Comparisons are made later, by whatever reads
the saved extractions. A violation of a required rule is reported as a failed
check, separately from an extraction failure, the way a failing test is reported
separately from a build break. [Enforcement in CI](#enforcement-in-ci) gives the
step's flow.

## Why Projections is a good home for it

1. **One model across ecosystems.** A rule written over `graph/v0` `depends-on`
   relationships works across npm workspaces, Cargo, NuGet and any custom
   extractor emitting that schema. The schema families give you a portable
   vocabulary.
2. **Violations have stable identities.** Projections already computes identity
   and correspondence between revisions. Because violations point at entities
   and relationships, a comparison view can show a reviewer which violations are
   new and which were already there, without that difference deciding anything.
3. **Violations drawn right on the projection.** Instead of printing a wall of
   text, a violation can highlight the offending entities and relationships
   inside the renderer, using the same visual channels as change emphasis.
4. **Safe, deterministic evaluation.** The Engine, a pure, sandboxed core,
   evaluates rules over documents that may come from CI artifacts. Evaluation
   requires no trust and produces the same verdict for the same inputs.

## Soundness: completeness and scope

Structural verification is only trustworthy if it is honest about what the model
can and cannot show.

### Positive and negative rules

- **Positive** rules ("A depends on B", "table `orders` exists") are as reliable
  as the extractor's _precision_.
- **Negative and universal** rules ("no path from A to B", "every service has an
  owner") also require the extraction to be _complete_ for the relevant
  relationship kinds, because they make a closed-world assumption. Dynamic
  imports, reflection, code generation and runtime wiring can easily hide edges
  from a static parser.

A pass has to mean "absent from a model known to be complete for this
relationship kind", not merely "we didn't spot it." Otherwise the rule offers
false confidence, which is worse than no rule at all.

**Requirement:** extractors must declare completeness (such as `complete`,
`partial` with stated limitations, or `unknown`) per entity kind, per
relationship kind, and per `data` field of a kind, alongside existing per-item
`confidence` (`authoritative`, `derived`, `inferred`) and provenance
`limitations`. Kinds alone are too coarse: a scan can find every package and
still miss some of what each package does, so `npm-package` can be complete
while its `data.capabilities` is partial.

A rule's **coverage** is complete when the extraction declares complete
everything the rule reads: the kinds its selections match and the fields its
selectors, bodies and lookups read. The type checker records the fields a CEL
expression reads; an expression that reads `data` it cannot resolve statically
needs its whole kind complete.

Observed counterexamples and coverage are kept apart:

- A **witnessed** counterexample rests only on facts present in the extraction:
  a relationship that exists, a value a field holds, a row a table lacks. It is
  as reliable as the extractor's precision, so it is reported and enforced
  whatever the coverage. Violations of `never`, `only`, `values`, `no-cycles`
  and `same-value` are always witnessed.
- A counterexample that rests on an absence is not witnessed. A `must`
  expression such as `item.data.?authenticated.orValue(false)` fails for a route
  whose field is missing, which shows a missing fact, not a missing
  authentication. The evaluator records whether a `must` expression's result for
  an item depended on a field or item that was absent; if it did, and the
  extraction does not declare that field complete, the item's result is
  **inconclusive** rather than a violation.
- Only an absence depends on coverage. A rule with no observed counterexample
  and partial coverage is **inconclusive**, never pass, and no conclusion that
  rests on an absence, such as a [stale exception](#matching), is drawn from it.

Execution-based extraction helps here. A constructed container is the ground
truth of what is registered, including reflective, conditional and
convention-based registrations that a static scanner would miss, so a DI
extractor can often declare its registrations complete where a parser cannot.

### Scope: inputs

When extraction runs code, the model depends on its inputs: profiles,
environment variables, config files, feature flags and selected targets. A
verdict therefore holds **for a specific set of extraction inputs**. "Holds
under the `production` profile" and "holds under `development`" are separate
claims. Determinism still holds (the same pinned inputs yield the same verdict),
and every verdict records the inputs and provenance it was evaluated against.
Exceptions are recorded against one of those input sets, the
[canonical inputs](#canonical-inputs).

### Outcomes

Evaluating a rule has one of four outcomes, its `outcome`:

| Outcome        | Meaning                                                                                                                          |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `pass`         | The model supports the rule, and it is complete enough for a negative or universal rule.                                         |
| `violation`    | The model contains a counterexample, which is reported with the IDs of the offending entities and relationships.                 |
| `inconclusive` | No counterexample was observed, and the rule reads data the extraction doesn't declare complete. The result says what's missing. |
| `error`        | The rule is invalid for this schema, for example an unknown kind or a type mismatch.                                             |

A violation always comes with a concrete counterexample because it was actually
observed. A pass on a negative rule is only as strong as the extractor's
declared completeness. What an outcome does in CI, once the rule's enforcement
level and exceptions apply, is the rule's `enforcement` (see
[Enforcement in CI](#enforcement-in-ci)).

## Shape of the feature

### Where rules live

Rules are declarative and live beside the projection definition, in a sibling
`<id>.rules.yaml` next to `.github/projections/<id>.json`, the way a comparator
lives in `<id>.comparator.yaml`. Each rule's exceptions live under the rule in
the same file, and the rules' tests in a sibling `<id>.rules.test.yaml` (see
[Rule tests](#rule-tests)). They are versioned with the repository. The
projection step reads them from the commit it projects, the way a linter reads
its configuration from the checkout, so a pull request that loosens a rule or
adds an exception changes a file reviewers can see. (Since then, each projection
has moved into its own folder: rules live in
`.github/projections/<id>/rules.yaml` beside `projection.json`, with their tests
in `rules.test.yaml`; see
[a projection's folder](../../contracts/definitions.md#a-projections-folder).)
Whether rules also need the protection comparators have in hosted views, which
judge a pull request with the base revision's comparator, is an open question.

### Who writes rules, and who reads them

Coding agents will write nearly every rule, as they already write nearly every
comparator; people will rarely type CEL. The format is therefore designed for
two readers, and saving keystrokes is not a goal:

1. **A person reviewing a diff.** A change to a rules file should say, in the
   diff alone, which constraint moved and which violation was accepted. Rules
   name the sets they constrain, keep shared data in tables a reviewer can scan,
   and state common constraints in a fixed vocabulary (`never`, `only`,
   `values`) whose meaning does not depend on reading an expression. Where one
   line can move many items (a glob in a selector, a row in a table), the review
   surfaces list the items it moved (see [Change impact](#change-impact)).
2. **An agent that must get the rule right.** The format gives an agent
   immediate, specific feedback:
   - a strict schema: every key is known, every reference to a selector, table
     or column must resolve, and anything else is an error, not a silent no-op;
   - type-checked expressions: each CEL expression is checked when the file
     loads against the fields the extraction's schema family declares, so a
     misspelled declared field or a comparison of a list with a string fails
     before any extraction runs. Extractor-specific `data` fields (such as
     self-topology's `capabilities` or Cargo's `kinds`) are not declared by any
     schema family today, so they are typed only where the extractor publishes a
     schema for its `data`; until then they are dynamic, and only rule tests
     catch a mistake in them. Publishing those schemas is a prerequisite for the
     full guarantee;
   - [rule tests](#rule-tests), in the same shape as comparator tests, so an
     agent can show that a rule fires on a counterexample and holds on a
     conforming item;
   - self-explaining violations: every violation names its rule, the offending
     items by ID and the reason in words, so the agent (or person) reading a
     failed step knows what to change without opening the rules file.

The constructs below exist only where they make a rule easier to review.
Anything they cannot express is written in CEL, the expression language
comparators already use.

### Rule format

```yaml
format: projections.rules
version: 0
selectors: # optional: named sets of entities and relationships
  entities: {}
  relationships: {}
tables: {} # optional: named data tables
rules: [] # the rules, each with its exceptions
```

The YAML subset rules files are read with, like comparators, allows no anchors
or aliases, so named selectors and tables are the only shared definitions.

#### Field paths

A field path names a field of an item, written from the item: `id`, `kind`, or
`data.` followed by the field's name, with one more `.name` step for each nested
object, such as `data.capabilityModules.jsonValue`. Every construct that names a
field (`field` in `values`, `same-value` and their exceptions, a table's `key`)
takes a field path as a value; no construct takes one as a YAML key.

#### Selectors

A selector names a set of entities or relationships once, with a description, so
each rule that uses it reads as a sentence and a reviewer checks the set in one
place. A rule refers to a declared selector by name, or writes one inline.

An **entity selector** matches an entity when every field it gives matches:

| Field   | Matches                                                                           |
| ------- | --------------------------------------------------------------------------------- |
| `kind`  | The entity's kind, exactly; a list matches any of its kinds.                      |
| `name`  | `data.name`, by glob; a list matches any of its globs.                            |
| `path`  | `data.path`, by glob; a list matches any of its globs.                            |
| `id`    | The entity's ID, by glob; a list matches any of its globs.                        |
| `data`  | Each named top-level `data` field: a string by glob, a number or Boolean exactly. |
| `in`    | An entity the named selector also matches.                                        |
| `not`   | An entity the given selector (a name or an inline selector) does **not** match.   |
| `where` | A CEL predicate over `item`, for anything the fields above cannot say.            |

A **relationship selector** takes `kind`, `data`, `in`, `not` and `where` in the
same way. A **relationship selection** chooses relationships by their ends and
themselves: `from` and `to` are entity selectors for the source and the target,
and `via` is a relationship selector; each is optional and, when absent, matches
anything.

The matching rules are deliberately small:

- Globs have two wildcards only: `*` matches any characters except `/`, and `**`
  matches any characters including `/`. There are no character classes or
  alternations, so a glob means exactly what it shows, and whether two globs can
  match one value is decidable.
- A list in a selector means any of its values. Comparing a selector field with
  a `data` field that holds a list or an object is a load error: list fields are
  judged with `values` or `where`, which say whether they mean any or all.
- `in` composes selectors: `{in: workspaces, not: skins}` is every workspace
  that is not a skin, so an exclusion made once (the repository root) carries
  into every set built from it.
- Selectors never match labels.

**Names, not encoded IDs.** IDs encode extractor details:
`workspace-dependencies` writes a second installed version of a package as
`package:lucide-react@1`, and `cargo-dependencies` writes local crates as
`cargo:<name>:local`. A selector over IDs has to anticipate every encoding, and
one it misses lets a violation through unnoticed. Selectors therefore match
`name` wherever the extractor records one. The worked examples assume that
`workspace-dependencies` and `cargo-dependencies` record each package's name in
`data.name`; today it is only the label. Exceptions still name violations by ID,
since an ID is exact.

**Matched counts.** The verification document reports how many items each named
selector matched, and warns about each glob in it that matched nothing. A
selector that matches nothing makes every rule over it pass vacuously, and a
misspelled glob is otherwise indistinguishable from a constraint that holds.

```yaml
selectors:
  entities:
    workspaces:
      description: Every workspace but the repository root.
      kind: package
      not: {path: '.'}
    skins:
      description: Host UI skins.
      in: workspaces
      name: '@githubnext/projections-skin-*'
    non-skins:
      description: Every workspace that is not a skin.
      in: workspaces
      not: skins
  relationships:
    production:
      description: Dependencies a workspace needs at run time.
      kind: [dependencies, peerDependencies, optionalDependencies]
```

#### Tables

A **table** is plain YAML data a reviewer can scan row by row, such as a
repository's layer table:

```yaml
tables:
  layers:
    description: The npm workspaces' layering, bottom to top.
    key: data.path
    precedence: first
    columns: [production, development]
    rows:
      - {key: packages/renderers/sdk, production: [packages/schemas]}
      - {key: 'packages/renderers/*', production: [packages/schemas, packages/renderers/sdk]}
```

- `key` is the field path rows are matched on, and each row's `key` is a glob
  over it. Every value in a column is a glob over the same field, so a table
  names entities the same way throughout. A column a row omits is empty.
- Two rows **overlap** when one value could match both. Overlapping rows are a
  load error, unless the table declares `precedence: first`, in which case the
  first matching row applies, and the order of rows is part of what a reviewer
  reads. A row that an earlier row entirely covers can never apply, so it is an
  error even then. Both checks are decidable because globs have only two
  wildcards.

A rule uses a table through a **lookup**, which states, where it is used, which
columns it reads and what a missing row means:

```yaml
to: {table: layers, columns: [production], missing: violation}
```

- `columns` is always a list; a lookup allows the union of the columns it names.
- `missing: violation` makes an entity with no row one violation of the rule,
  and nothing else about it is judged. In `only`, the entity is the source, and
  every entity the scope's `from` selects is looked up, including one with no
  relationships in scope, so a workspace with no row is reported even if it has
  no dependencies.
- `missing: skip` puts an entity with no row outside the rule.

There is no default: a reviewer sees, at the lookup, whether a new package
without a row fails or is ignored. In CEL, `tables.<name>.row(entity)` returns
the entity's row as an optional value.

#### Rules

Every rule has an `id`, a `description`, an `enforcement` level, exactly one
body and optional `exceptions`. A body holds all its parameters. It chooses what
it judges with `select` (`only` with `scope`, described below), and takes an
optional `message`, a CEL expression that replaces the generated message.

| Body         | Selects                              | Says                                                          |
| ------------ | ------------------------------------ | ------------------------------------------------------------- |
| `never`      | a relationship selection             | No selected relationship exists, or no path of them.          |
| `only`       | a relationship selection             | Every relationship in scope matches one of the allowed forms. |
| `values`     | entities                             | A list field contains none of, or only, the listed values.    |
| `must`       | entities or a relationship selection | A CEL expression holds for each selected item.                |
| `no-cycles`  | a relationship selection             | The selected relationships form no cycle.                     |
| `same-value` | entities                             | The selected entities agree on one value of a field.          |

**`never`** forbids the relationships its selection chooses. `reach` is
required, so a reviewer sees which form a rule takes:

- `reach: direct` makes each selected relationship a violation.
- `reach: transitive` makes each path a violation that leads from a `from`
  entity to a `to` entity through relationships `via` selects, whatever the
  entities in between. The violation names the two ends, and its evidence is the
  shortest such path.

```yaml
- id: ui-never-reaches-db
  description: The UI never depends on the database layer, directly or not.
  enforcement: required
  never:
    select:
      from: {name: '@acme/ui'}
      to: {name: '@acme/db'}
      via: {kind: dependencies}
    reach: transitive
```

**`only`** separates which relationships it judges from which of those it
permits:

```yaml
only:
  scope: # the relationships the rule judges
    from: skins
    to: workspaces
    via: production
  allow: # the forms a judged relationship may take
    - to: primitives
```

- `scope` is a relationship selection. A relationship outside it is never
  judged, whatever it is.
- Each judged relationship must match at least one entry of `allow`. An entry
  gives `to` (an entity selector or a lookup) and `via` (a relationship
  selector), and matches a relationship that satisfies every part it gives. In a
  lookup, the row is the source's.

The two halves read in opposite directions, which is why they are separate:
widening `scope` judges more relationships and makes the rule stricter, while
widening `allow` permits more and makes it looser. A rule with nothing in scope
passes, which is right (a skin with no first-party dependencies breaks no
layering) but proves nothing, so [rule tests](#rule-tests) require a judged item
that conforms.

**`values`** constrains the values of a list field of the entities `select`
chooses:

```yaml
values:
  select: renderers
  field: data.capabilities
  none-of: [fs, network, process]
```

With `none-of`, each listed value the field contains is a violation; with
`subset-of`, each value the field contains that is not listed is one. An absent
field is an empty list. The field must hold a list of strings, numbers or
Booleans.

**`must`** is CEL, for what the other bodies cannot say:

```yaml
must:
  select: {kind: route}
  expression: item.data.?authenticated.orValue(false)
  message: "'route ' + prose.code(item.id) + ' is not authenticated'"
```

`select` is an entity selector or a relationship selection (a map with `from`,
`to` or `via`). Each selected item is `item`; for a relationship, `from` and
`to` are its end entities; `entity(id)` looks up any entity, and
`tables.<name>.row(entity)` any row. `message` is required, since there is no
fixed vocabulary to generate one from, and it may use the `prose` helpers
comparator messages use, such as `prose.code`, which formats a value as code.

**`no-cycles`** judges the graph of the relationships `select` chooses, and
reports each strongly connected component of more than one entity, and each
entity related to itself. Reporting components rather than elementary cycles
keeps the result linear in the size of the graph and stable when one more edge
closes another loop inside the same component.

**`same-value`** reports when the entities `select` chooses hold more than one
distinct value of `field`, for example
`same-value: {select: released-workspaces, field: data.version}` for packages
released in lockstep.

#### Violations and their messages

A violation is keyed by its rule and by IDs or values from the extraction. The
keys are named for the role each plays in the rule's body, so a key reads the
same in a violation, an exception and a rule test:

| Violation                            | Keys                       | Values                                                      |
| ------------------------------------ | -------------------------- | ----------------------------------------------------------- |
| `never`, `only`, relationship `must` | `from`, `to`               | the source entity and the target entity                     |
| a missing row (`missing: violation`) | `from`                     | the entity with no row                                      |
| `values`                             | `entity`, `field`, `value` | the entity, the rule's field path and the offending value   |
| entity `must`                        | `entity`                   | the entity                                                  |
| `no-cycles`                          | `members`                  | the component's member IDs, sorted                          |
| `same-value`                         | `field`, `value`           | the rule's field path and the distinct values found, sorted |

Relationships are keyed by their ends rather than by their own IDs because end
IDs are what a reader recognizes, and because relationship IDs encode extractor
details (one extractor writes `bundles:a->b`, another a JSON tuple). Several
relationships between the same pair, such as a dependency and a bundle, are one
violation with each relationship as evidence. The second key (`to`, `value`)
lets a rule report several violations on one entity, each of which can be
excepted on its own. `field` repeats the rule's field path, so a violation or an
exception names what it is about without the rule beside it.

Bodies other than `must` generate their message from the rule's vocabulary, the
selectors' names and the items, for example:

> `npm:@githubnext/projections-renderer-gallery` bundles
> `npm:@githubnext/projections-cli`: `presentation` never reaches `collection`
> (presentation-never-reaches-collection).

A missing row names the entity, its key and the table:

> `workspace:@githubnext/projections-example` (`data.path` `packages/example`)
> has no `layers` row (workspaces-depend-downward).

#### Change impact

A one-line change to a selector or a table can move many items in or out of a
rule. When a pull request changes either, the review surfaces (the pull request
comment and the viewer) list, for each changed selector or table, the rules that
use it and the IDs whose selection or row changed, computed by evaluating both
versions of the definitions against the pull request's extraction. A reviewer
then sees that a widened glob now also selects `packages/renderers/harness`, not
only that the glob changed. This is presentation: the verdict still depends only
on the revision projected.

### Facts come from the extractor

Anything that requires a parser or compiler stays in the extractor; rules only
inspect the extracted document. Facts are keyed by modules or logical units,
never by file lines. Files and line numbers belong in evidence, which
comparisons ignore, so moving code around doesn't spuriously create or clear a
violation.

### Evaluation

The Engine evaluates rules within bounds on time, memory and result size, and
stays pure and deterministic. Per-item rules fit CEL directly. Transitive
reachability, cycles and joins between entities and relationships fit a
Datalog-style model (similar to CodeQL), which could sit behind the shorthands
and document rules.

If the built-in bodies later turn out to be too narrow, we can pick an escape
hatch from:

- **Rego** (OPA): familiar to platform and security teams for policy over
  structured documents.
- **GQL / Cypher**: graph-native and ISO-standardized (GQL), giving the richest
  path queries.
- A **Wasm rule module** running under the same sandbox contract as comparators,
  for teams that need arbitrary logic.

We recommend shipping the built-in bodies first and letting real usage tell us
which escape hatch is needed.

## Exceptions

When a team adopts a new rule, it usually starts with existing violations.
Rather than leaving the rule `advisory` until everyone learns to ignore it, it
can be `required` with its existing violations recorded as exceptions. Each
exception names the violation it accepts by ID and says why it is acceptable, so
debt can shrink but never grow. `advisory` stays useful for rules being tried
out, and for rules whose extraction is only partly complete.

### Format

Exceptions are listed under the rule they belong to, so a reviewer sees a rule
and what it tolerates together, and deleting a rule deletes its exceptions. An
entry is exact by default: it names one violation.

```yaml
rules:
  - id: engine-json-at-the-boundary
    # …
    exceptions:
      - entity: crate:projections-engine
        field: data.capabilityModules.jsonValue
        value: src/pairing
        reason: >-
          Pairing selects, from a definition read as untyped JSON, the part the
          definition digest covers.
```

Each entry names its violation with the keys
[the violation table](#violations-and-their-messages) gives the rule's body, and
the schema checks them per body: an entry under a `never` rule that gives
`entity`, or one under a `values` rule that gives `to`, is a load error.

- `from` and `to`, for `never`, `only` and relationship `must` rules: the IDs of
  the violation's source and target entities. An entry for a missing row gives
  `from` alone.
- `entity`, for `values` and entity `must` rules: the ID of the violating
  entity. A `values` entry also gives `field`, which must be the rule's field
  path, and `value`, the offending value, so an exact entry names exactly one
  violation.
- `field` and `value`, for `same-value` rules: the rule's field path and the
  sorted list of distinct values the rule found.
- `members`, for `no-cycles` rules: the sorted IDs of the component's members.
- `via`: for a relationship rule, a relationship selector every relationship of
  the violation must match. Because a violation is keyed by its ends, it
  collects every relationship between them; `via` keeps an exception granted for
  one kind of use (a build-time bundle) from also covering another (a run-time
  load) between the same pair.
- `reason`: why the violation is acceptable, in a sentence a reviewer can judge.
  It is required and may not be empty.

Keys are IDs and values from the extraction, never files or lines.

A **budget** is the explicit alternative to an exact entry. In a relationship or
`values` rule, `max` in place of the last key (`to` or `value`) accepts up to
that many of the rule's violations on the `from` or `entity` the entry names,
whatever their targets or values. Which violations a budget covers can change
with no change to the file: a package that drops one excepted library and adopts
another still passes. A budget therefore suits only debt that is counted rather
than named, such as a package's seventeen dependencies on a component kit it is
migrating away from, and its reason should say so. For one rule and entity,
entries are either exact or a single budget; mixing them is a load error, so no
violation is covered twice.

A rule with `reach: transitive` takes no exceptions. Its violation names two
ends, and a path between them is evidence, not a boundary: an exception for the
pair would also accept every other path between them, including ones added
later. Until exceptions can name paths, such a violation is fixed, or the rule
is split into direct rules that can be excepted one relationship at a time.

### Matching

An entry has a **match condition**, which says which violations it is about (its
rule and its keys: all of them for an exact entry, all but the one `max`
replaces for a budget), and **acceptance**, which says whether it accepts them
(`via`, and a budget's `max`). After evaluation, each violation and entry is
classified:

| State          | When                                                                        | Effect                                          |
| -------------- | --------------------------------------------------------------------------- | ----------------------------------------------- |
| **excepted**   | An entry's match condition matches the violation, and the entry accepts it. | Reported with the entry; doesn't fail the step. |
| **unexcepted** | No entry matches the violation, or the one that matches does not accept it. | Fails a `required` rule; warns for `advisory`.  |
| **stale**      | An entry's match condition matches no violation.                            | Fails the step.                                 |
| **loose**      | A budget's `max` is above the number of violations it matches.              | Fails the step.                                 |

- A violation that an entry matches but does not accept is reported with that
  entry and why: a relationship outside its `via`, or more violations than its
  budget. The entry is neither stale nor loose; it still describes real debt.
- When an entity has more violations than its budget, none of them is excepted.
  Deciding which one is new would need a second revision to compare with, which
  is exactly what a rule must not depend on.
- Stale and loose entries fail at either enforcement level, because they are
  defects in the rules file rather than in the system: the debt they recorded
  shrank, and the file must say so. They are reported separately, since one is
  removed and the other lowered.

Stale and loose are conclusions from an absence, so they are drawn only when the
evaluation can show that the debt is gone:

- **Coverage.** The extraction declares complete everything the rule reads (see
  [Soundness](#soundness-completeness-and-scope)). Otherwise a missing violation
  may be a gap in the model.
- **Inputs.** The extraction was made with the canonical inputs (below).
  Otherwise a violation that exists only under other inputs may be absent from
  this one.
- **Identities.** The exceptions were recorded against the extractor and
  identity version that made the extraction (below). Otherwise an ID may name
  another item, or the same item may have another ID
  ([#460](https://github.com/githubnext/projections/issues/460)).

When any fails, entries are kept as they are, and neither state is reported.
Observed violations are still matched and enforced.

### Identity versions

An exception keys its violation by IDs, and an ID names the same unit only as
long as the extractor writes IDs the same way. A release can change that: #440
gave every non-local `cargo-dependencies` package a new ID. With the `@v0`
Action, the first run on that release is in a pull request that changed nothing,
and without a guard every exception there would be stale while the same
violations returned unexcepted under their new IDs.

Each built-in extractor therefore has an **identity version**, recorded as the
extraction's `provenance.extractor.version`, which changes whenever a release
changes how it writes IDs (`cargo-dependencies` is at 2 since #440; the others
are at 1). The rules file records the version its exceptions were recorded
against, in `recorded-with: {extractor, version}`, which the recording command
writes. When the extraction's differ, the step treats it like non-canonical
inputs: it enforces what it observes, concludes nothing from an absence (no
exception is stale or loose), and warns that the exceptions need re-recording.
Both values come from the commit and its extraction, so the verdict still judges
one revision. A file without `recorded-with` is never checked.

### Canonical inputs

Exceptions are recorded against one set of extraction inputs: the inputs the
projection definition declares, which the CI `project` step extracts with. The
verification document records whether an extraction used them. A local run with
a development profile, or with an input overridden, enforces what it observes
but never finds an exception stale or loose. Changing the canonical inputs is a
change to the definition, beside the rules file in the same diff, and any
exception it makes stale fails in that pull request. A constraint that must hold
under several profiles is enforced through one projection definition per
profile, each with its own rules file, so each exception belongs to exactly one
input set.

### Recording and paying down

Agents record and pay down exceptions through the CLI rather than by editing
YAML: a command such as `projections enforce --record` rewrites the rules file
from a canonical, fully covered evaluation. It removes stale entries and lowers
loose budgets to the current count, and it refuses to run on any other
evaluation. It records the extraction's extractor and identity version in
`recorded-with`, so recording is also how exceptions are brought up to a new
identity version.

A rename would otherwise lose the reason: the renaming pull request makes the
entry stale, and the violation returns under the new ID with no entry. A
definition already declares renames for comparisons, as `correspondence`, which
the runner records as each renamed item's `previousIds`. When a stale entry's
IDs, renamed that way, name a violation no entry accepts, the verification
document lists the entry as moved, and the recording command rewrites its IDs in
place, keeping its reason, so the diff reads as one debt renamed rather than one
debt paid and one new. The renaming revision still fails until the entry moves,
since it changed what the entry names. A built-in whose IDs change could ship
the same mapping as `previousIds`; until one does, re-recording after an
identity version change keeps only the entries whose IDs didn't change. With
`--add`, it also appends an exact entry for each violation that no entry
matches, with an empty `reason` that the schema rejects until someone writes
one; it never adds a budget. It adds nothing for a rule with
`reach: transitive`, which takes no exceptions, nor for a violation an entry
matches but does not accept (a relationship outside its `via`, or a budget
exceeded): an added entry would mix exact entries with a budget or repeat an
entry, so the command lists those violations with the entry that rejected them
for someone to decide on. Paying down debt is therefore a diff that only deletes
or lowers, and accepting new debt is a diff that adds a reasoned entry, both of
which a reviewer can judge at a glance. The command preserves the file's
comments and order; `considered variance add`, which strips comments from
`.considered.yaml`, shows why that matters for a file people review.

### Compared with this repository's allowlists

This repository already runs strict checks with recorded exceptions:

| File                                         | Keyed by   | Records                                   | Stale entries                            | Rewritten by                      |
| -------------------------------------------- | ---------- | ----------------------------------------- | ---------------------------------------- | --------------------------------- |
| `.portability.yaml`                          | path, rule | a reason                                  | fail when they no longer match           | hand                              |
| `.silent-failures.yaml`                      | path       | an exact count and a reason               | fail when the count is higher or lower   | hand                              |
| `.considered.yaml` (`variances`)             | path       | a ceiling per metric, a kind and a reason | printed in every report; removed by hand | `considered variance add`         |
| `tools/scripts/check-machines/baseline.json` | path       | a count                                   | the count only shrinks                   | `--update`, which never raises it |

Rule exceptions keep what those share: an entry per accepted violation, a
reason, a count where the debt is counted, and failure when an entry outlives
the debt it recorded. Like Considered's variances, they live in the file that
holds the rules and are rewritten by a command. They differ in one respect:
those checks judge source text, so they key by path, and rule exceptions key by
extraction ID, because rules judge the extracted model.

## Enforcement in CI

### The flow

The CI `project` step runs, for each projection:

1. **Extract.** The extractor produces the extraction with the definition's
   inputs. Extractors never see rules or exceptions, so a rule cannot change the
   facts it judges.
2. **Load.** The step loads the rules file, with its exceptions, from the same
   checked-out commit, and validates it against the schema and the extraction's
   schema family.
3. **Evaluate.** The Engine evaluates every rule against the extraction and
   produces, per rule, its `outcome`, its observed violations, keyed by rule and
   by the keys of the rule's body, with their messages and evidence, and its
   coverage.
4. **Match.** The step matches violations against exceptions, as
   [Matching](#matching) describes: excepted violations are reported but don't
   fail; unexcepted ones fail for `required` rules and warn for `advisory` ones;
   stale and loose exceptions fail, when the evaluation is canonical and fully
   covered. The result is each rule's `enforcement`.
5. **Emit.** The step writes a verification document beside the extraction in
   the run's artifact. The CI log, the viewer and opt-in pull request comments
   all show that document.

The verification document has its own schema, format `projections.verification`,
version 0. Each rule has two results: its `outcome`, what the rule found in the
extraction, and its `enforcement`, what that means in CI once the rule's level
and exceptions apply. A rule whose only violations are excepted has an `outcome`
of `violation` and an `enforcement` of `pass`.

```json
{
  "format": "projections.verification",
  "version": 0,
  "projection": "self-topology",
  "revision": "4f1c…",
  "extraction": {"digest": "sha256:…", "inputs": {}, "canonicalInputs": true},
  "rules": {"path": ".github/projections/self-topology.rules.yaml", "digest": "sha256:…"},
  "selectors": {"engine": {"matched": 5, "unmatchedGlobs": []}},
  "enforcement": "pass",
  "results": [
    {
      "rule": "engine-json-at-the-boundary",
      "level": "required",
      "outcome": "violation",
      "coverage": "complete",
      "selected": 1,
      "violations": [
        {
          "entity": "crate:projections-engine",
          "field": "data.capabilityModules.jsonValue",
          "value": "src/pairing",
          "message": "`crate:projections-engine` has `src/pairing` in `data.capabilityModules.jsonValue`, outside `src/main`, `src/parse`, `src/wasm` (engine-json-at-the-boundary).",
          "evidence": {"entities": ["crate:projections-engine"], "relationships": []},
          "exception": "/rules/1/exceptions/0"
        },
        {
          "entity": "crate:projections-engine",
          "field": "data.capabilityModules.jsonValue",
          "value": "src/review",
          "message": "`crate:projections-engine` has `src/review` in `data.capabilityModules.jsonValue`, outside `src/main`, `src/parse`, `src/wasm` (engine-json-at-the-boundary).",
          "evidence": {"entities": ["crate:projections-engine"], "relationships": []},
          "exception": "/rules/1/exceptions/1"
        }
      ],
      "enforcement": "pass",
      "excepted": 2,
      "unexcepted": 0,
      "staleExceptions": [],
      "looseExceptions": []
    }
  ]
}
```

- `level` is the rule's enforcement level, `required` or `advisory`.
- `outcome` is one of the four [outcomes](#outcomes); `coverage` is `complete`
  or `partial`, and `selected` counts the items the rule judged.
- Each violation carries the keys of the rule's body, as
  [the violation table](#violations-and-their-messages) gives them.
- `exception` is a JSON pointer to the matched entry in the rules file at the
  same revision, from which viewers show its reason and line. Stale and loose
  exceptions are listed by pointer too.
- A rule's `enforcement` is `fail` for a `required` rule with an unexcepted
  violation or for any rule with a stale or loose exception, `warn` for an
  `advisory` rule with an unexcepted violation, and `pass` otherwise.
- The document's `enforcement` is `fail` when any rule's `enforcement` is `fail`
  or any rule's `outcome` is `error`, `warn` when any rule's `enforcement` is
  `warn`, and `pass` otherwise; whether `inconclusive` fails is the strictness
  question below.

### Why this still judges one revision

Every input to the verdict comes from one commit: the extraction of that commit,
and the rules and exceptions read from that commit. Nothing is compared with a
base revision or a stored baseline. Exceptions do not turn the rule into a
ratchet: they are part of the revision, reviewed like code, and they say which
violations that revision accepts. Two pull requests that each add a violation
must each add an exception, and the merge of both contains both, visibly.

### Why the keys are IDs

An extraction ID names the same unit at every revision, whatever else changes
around it; a file line moves whenever code is added above it. Keying exceptions
by ID means an exception survives reformatting and moves, and ends only when the
violation itself does. It also makes exceptions the same identities the rest of
Projections uses, so the viewer can draw an excepted violation on the item it
names, and a comparison can match violations between revisions without any
line-mapping heuristics.

## Rule tests

Rules are tested the way comparators are. A sibling `<id>.rules.test.yaml`,
format `projections.rule-tests` version 0, holds cases, and
`projections check -p <id>` runs them. Each case gives one extraction (rules
judge one, so there is no before and after) and what each rule must find in it:

- `rules` optionally limits a case to the rules it lists, so a case about one
  rule needn't account for every other.
- `expect` gives each rule in the case its `outcome` and, for a violation, every
  violation by the keys of the rule's body, as
  [the violation table](#violations-and-their-messages) gives them. It may also
  give `selected`, the number of items the rule judged. Every violation is
  listed, so a rule that fires too often fails as surely as one that never
  fires.
- The extraction is complete for every kind and field unless the case declares
  `completeness` in the form extractions declare it; a case for an
  `inconclusive` outcome declares the field the rule reads `partial`.
- Every case states the extraction's schema, so its expressions are type-checked
  against the same schema family as the real extraction. For extractor-specific
  `data` fields that no schema declares, the cases are the only check.

Cases evaluate rules without their exceptions: a rule's tests say what the rule
means, and its exceptions say what one revision of one repository accepts. Two
checks keep agents honest. Across its cases, every rule must report at least one
violation, so a rule that can never fire is caught. And every rule must have a
**conforming witness**, so a rule that passes only because it selects nothing is
caught too: an empty selection passes, but it is not a witness.

- For `only`, `values`, `must` and `same-value`, which judge items that can
  conform, the witness is an item the rule judges and does not report.
- For `never` and `no-cycles`, every selected relationship or component is a
  violation, so no judged item can conform. Their witness is a passing case in
  which every entity selector the body names (`from` and `to`) matches at least
  one entity, and the relationships between them are ones the rule does not
  select: two layers that exist and are not connected, or a dependency graph
  with relationships and no cycle.

## Worked examples

These ten rules for this repository stress-test the format. They come from a
survey of the invariants this repository documents and of the checks that
enforce them today; the counts are those on `main` when it was written. Each
file sits beside its projection's definition. `workspace-dependencies` and
`cargo-dependencies` need definitions that name those built-in extractors, and
both extractors need to record `data.name` (see [Selectors](#selectors));
`self-topology` exists.

### `workspace-dependencies.rules.yaml`

The npm layer table moves from `tools/scripts/check-boundaries/layers.mjs` into
a table reviewers can see beside the rules that use it. The table below shows
its first rows; the rest follow today's table entry for entry, in order.

```yaml
format: projections.rules
version: 0

selectors:
  entities:
    workspaces:
      description: Every workspace but the repository root.
      kind: package
      not: {path: '.'}
    skins:
      description: Host UI skins.
      in: workspaces
      name: '@githubnext/projections-skin-*'
    primitives:
      description: The host UI primitive contract every skin implements.
      in: workspaces
      name: '@githubnext/projections-host-primitives'
    non-skins:
      description: Every workspace that is not a skin.
      in: workspaces
      not: skins
    component-libraries:
      description: Component and icon libraries for host UI, at any installed version.
      kind: external-package
      name:
        - '@radix-ui/*'
        - '@vscode-elements/*'
        - '@vscode/codicons'
        - lucide-react
        - cmdk
        - class-variance-authority
  relationships:
    production:
      description: Dependencies a workspace needs at run time.
      kind: [dependencies, peerDependencies, optionalDependencies]
    development:
      description: Dependencies for tests, builds and bundling only.
      kind: devDependencies

tables:
  layers:
    description: >-
      The npm workspaces' layering, bottom to top. `production` lists the
      workspaces a workspace may depend on; `development` lists those it may
      also use in development only. Specific rows come before the globs that
      cover them, such as `packages/renderers/sdk` before
      `packages/renderers/*`, so the first matching row applies.
    key: data.path
    precedence: first
    columns: [production, development]
    rows:
      - {key: packages/schemas}
      - {key: packages/machine}
      - {key: packages/engine/js, production: [packages/schemas]}
      - {key: packages/comparators/runtime/js, development: [packages/engine/js]}
      - {key: packages/renderers/sdk, production: [packages/schemas]}
      - key: packages/renderers/kit
        production: [packages/schemas, packages/renderers/sdk]
        development: [packages/engine/js]
      # … the remaining rows of today's table, in its order …
      - {key: tools/cli}

rules:
  - id: workspaces-depend-downward
    description: >-
      Workspaces depend strictly downward: each has a row in the layer table,
      and depends only on the workspaces its row lists.
    enforcement: required
    only:
      scope:
        from: workspaces
        to: workspaces
      allow:
        - via: production
          to: {table: layers, columns: [production], missing: violation}
        - via: development
          to: {table: layers, columns: [production, development], missing: violation}

  - id: skins-depend-only-on-primitives
    description: >-
      Every production dependency a skin has on a first-party workspace is on
      the primitive contract. A skin may have none, and its dependencies on
      external packages, such as its component library, are outside the rule.
    enforcement: required
    only:
      scope:
        from: skins
        to: workspaces
        via: production
      allow:
        - to: primitives

  - id: component-libraries-only-in-skins
    description: >-
      Only a skin depends in production on a component or icon library for host
      UI; the headless core, the views and the Inspector depend on no design
      system.
    enforcement: advisory
    never:
      select:
        from: non-skins
        to: component-libraries
        via: production
      reach: direct
```

- `workspaces-depend-downward` passes today. Its lookups' `missing: violation`
  also enforces the tenth chosen rule, `every-workspace-has-a-layer`, which
  therefore has no entry of its own: a workspace without a row is reported once,
  under this rule, whether or not it has dependencies, rather than once per
  dependency or not at all. The violation is keyed by the workspace alone, as
  `from`, and its message reads:

  > `workspace:@githubnext/projections-example` (`data.path` `packages/example`)
  > has no `layers` row (workspaces-depend-downward).

  The root workspace is outside the rule, as `checkLayers` excludes it today.

- `skins-depend-only-on-primitives` is the structural safeguard of the
  [host UI architecture proposal](host-ui-architecture.md), and the first rule
  we intend to enforce on Projections itself. It passes because no skin exists
  yet, and `skins` reports that it matched nothing, so the pass is visibly
  vacuous. Until enforcement ships, `npm run check:boundaries` holds the line
  for this repository's workspaces, and it keeps checking imports against
  declarations, which no rule over manifests can see.
- `component-libraries-only-in-skins` enforces an invariant CONTRIBUTING states
  but this repository does not check ("nothing depends on a design system").
  Matching by name covers every installed version of each library. Plain
  `lucide`, the renderers' SVG icon data, is not a host component library and
  stays outside the selector. It reports 20 violations today, which are the
  dependencies the skin migration moves, so it starts `advisory`. When the skins
  exist, it becomes `required`, and whatever remains is recorded as exceptions;
  recorded today, they would read:

```yaml
exceptions:
  # A budget: which components the core holds changes as they move.
  - from: workspace:@githubnext/projections-host
    max: 17
    reason: >-
      The headless core still holds its shadcn/ui components and the Radix
      primitives under them until they move into a skin; the set changes
      component by component, so it is counted rather than named.
  - from: workspace:@githubnext/projections-host-vscode
    to: package:@vscode-elements/elements
    reason: The VS Code views still render with VS Code Elements until they move into a skin.
  - from: workspace:@githubnext/projections-host-vscode
    to: package:@vscode/codicons
    reason: The VS Code views still use Codicons until they move into a skin.
  - from: workspace:@githubnext/projections-inspector
    to: package:lucide-react
    reason: The Inspector still depends on lucide-react directly until it moves onto the primitives.
```

The exact entries end one by one as packages move, and the budget can only fall,
so the file shows the migration's progress. A swap in the Inspector from
`lucide-react` to `cmdk` would be a new, unexcepted violation; the same swap
inside the core's budget would not, which is the trade a budget makes.

The tests, in `workspace-dependencies.rules.test.yaml`, cover a workspace
without a layer row, and, for the skin rule, a forbidden first-party target, an
ignored external target and an empty skin:

```yaml
format: projections.rule-tests
version: 0
cases:
  - name: a workspace without a layer row is reported once, even with no dependencies
    rules: [workspaces-depend-downward]
    extraction:
      protocolVersion: 0
      schema: graph/v0
      entities:
        - id: workspace:@githubnext/projections-example
          kind: package
          label: '@githubnext/projections-example'
          data: {name: '@githubnext/projections-example', path: packages/example}
        - id: workspace:@githubnext/projections-engine
          kind: package
          label: '@githubnext/projections-engine'
          data: {name: '@githubnext/projections-engine', path: packages/engine/js}
        - id: workspace:@githubnext/projections-schemas
          kind: package
          label: '@githubnext/projections-schemas'
          data: {name: '@githubnext/projections-schemas', path: packages/schemas}
      relationships:
        - id: dependency:engine-schemas
          kind: dependencies
          from: workspace:@githubnext/projections-engine
          to: workspace:@githubnext/projections-schemas
    expect:
      workspaces-depend-downward:
        outcome: violation
        violations:
          - from: workspace:@githubnext/projections-example

  - name: a skin may depend on the primitives, but not on the headless core
    rules: [skins-depend-only-on-primitives]
    extraction:
      protocolVersion: 0
      schema: graph/v0
      entities:
        - id: workspace:@githubnext/projections-skin-example
          kind: package
          label: '@githubnext/projections-skin-example'
          data: {name: '@githubnext/projections-skin-example', path: packages/skins/example}
        - id: workspace:@githubnext/projections-host-primitives
          kind: package
          label: '@githubnext/projections-host-primitives'
          data: {name: '@githubnext/projections-host-primitives', path: packages/host/primitives}
        - id: workspace:@githubnext/projections-host
          kind: package
          label: '@githubnext/projections-host'
          data: {name: '@githubnext/projections-host', path: packages/host/core}
      relationships:
        - id: dependency:skin-primitives
          kind: dependencies
          from: workspace:@githubnext/projections-skin-example
          to: workspace:@githubnext/projections-host-primitives
        - id: dependency:skin-core
          kind: dependencies
          from: workspace:@githubnext/projections-skin-example
          to: workspace:@githubnext/projections-host
    expect:
      skins-depend-only-on-primitives:
        outcome: violation
        selected: 2
        violations:
          - from: workspace:@githubnext/projections-skin-example
            to: workspace:@githubnext/projections-host

  - name: a skin's dependency on its component library is outside the rule
    rules: [skins-depend-only-on-primitives]
    extraction:
      protocolVersion: 0
      schema: graph/v0
      entities:
        - id: workspace:@githubnext/projections-skin-example
          kind: package
          label: '@githubnext/projections-skin-example'
          data: {name: '@githubnext/projections-skin-example', path: packages/skins/example}
        - id: package:@radix-ui/react-menu
          kind: external-package
          label: '@radix-ui/react-menu'
          data: {name: '@radix-ui/react-menu'}
      relationships:
        - id: dependency:skin-radix
          kind: dependencies
          from: workspace:@githubnext/projections-skin-example
          to: package:@radix-ui/react-menu
    expect:
      skins-depend-only-on-primitives: {outcome: pass, selected: 0}

  - name: a skin with no dependencies passes, without witnessing anything
    rules: [skins-depend-only-on-primitives]
    extraction:
      protocolVersion: 0
      schema: graph/v0
      entities:
        - id: workspace:@githubnext/projections-skin-example
          kind: package
          label: '@githubnext/projections-skin-example'
          data: {name: '@githubnext/projections-skin-example', path: packages/skins/example}
      relationships: []
    expect:
      skins-depend-only-on-primitives: {outcome: pass, selected: 0}
```

The first case is both `workspaces-depend-downward`'s counterexample and its
witness: it reports the workspace without a row, and judges the Engine's
dependency on the schemas without reporting it. The second is the skin rule's
counterexample and witness: it judges two relationships and reports one. The
last two pass with nothing selected, which is what they assert.

### `self-topology.rules.yaml`

These rules replace the `violations` bookkeeping in
`self-topology.comparator.yaml`, which keeps a list of violations in its
metadata today because there is nowhere to enforce rules on one extraction. The
comparator keeps only presentation. Self-topology's IDs are a kind and a package
name (`crate:projections-engine`), with nothing encoded, so selecting by ID
reads as plainly as by name.

```yaml
format: projections.rules
version: 0

selectors:
  entities:
    engine:
      description: The Engine and the comparator modules it runs.
      id:
        - crate:projections-engine
        - crate:projections-engine-verified
        - crate:projections-comparator-default
        - crate:projections-comparator-rules
        - crate:projections-rules-yaml
    renderers:
      description: Renderer packages, without the test infrastructure beside them.
      kind: npm-package
      path: 'packages/renderers/**'
      not: {path: [packages/renderers/harness, packages/renderers/testing]}
    presentation:
      description: Everything that draws a projection.
      path: ['packages/renderers/**', 'packages/host/**']
    collection:
      description: The extractors and the CLI that runs them.
      path: ['packages/extractors/**', packages/cli]
  relationships:
    reaches:
      description: Any use of another unit; containment is structure, not use.
      not: {kind: contains}
    dependencies:
      description: Declared dependencies between units.
      kind: depends-on

rules:
  - id: engine-has-no-host-dependencies
    description: >-
      The Engine has no filesystem, process, network, clock, randomness,
      environment or DOM dependencies, directly or through the extractor SDK.
    enforcement: required
    values:
      select: engine
      field: data.capabilities
      none-of: [fs, sdkFs, process, sdkProcess, network, clock, random, environment, dom]

  - id: engine-json-at-the-boundary
    description: >-
      Untyped JSON (serde_json::Value) stays in the Engine's boundary modules.
    enforcement: required
    values:
      select: {id: crate:projections-engine}
      field: data.capabilityModules.jsonValue
      subset-of: [src/main, src/parse, src/wasm]
    exceptions:
      - entity: crate:projections-engine
        field: data.capabilityModules.jsonValue
        value: src/pairing
        reason: >-
          Pairing selects, from a definition read as untyped JSON, the part the
          definition digest covers.
      - entity: crate:projections-engine
        field: data.capabilityModules.jsonValue
        value: src/review
        reason: >-
          Review classifies a comparison read as untyped JSON and returns the
          classification as JSON for the `review` operation.

  - id: renderers-stay-pure
    description: Renderers do no filesystem, process or network I/O.
    enforcement: required
    values:
      select: renderers
      field: data.capabilities
      none-of: [fs, network, process]

  - id: presentation-never-reaches-collection
    description: >-
      Nothing that renders depends on, bundles, loads, spawns or messages an
      extractor or the CLI; presentation consumes extractions as data.
    enforcement: required
    never:
      select:
        from: presentation
        to: collection
        via: reaches
      reach: direct
    exceptions:
      - from: npm:@githubnext/projections-renderer-gallery
        to: npm:@githubnext/projections-cli
        via: {kind: bundles}
        reason: >-
          Build time only: the gallery's fixtures script runs the built CLI to
          generate fixtures. Nothing the gallery ships reaches the CLI.

  - id: no-dependency-cycles
    description: No units depend on each other in a cycle.
    enforcement: required
    no-cycles:
      select:
        via: dependencies
```

- `engine-has-no-host-dependencies` enforces what docs/contracts.md states and
  nothing checks today ("The Engine has no filesystem, Git, process, network,
  DOM, host theme, or clock dependencies"). It passes; the Engine's `stdio`
  comes from its binary, `src/main`, and is allowed.
- `engine-json-at-the-boundary` has two violations today, `src/pairing` and
  `src/review`, each recorded by module. A third module reading untyped JSON is
  a new value no entry matches, so it fails; typing either module makes its
  entry stale, so the step fails until the entry is removed.
- `renderers-stay-pure` passes. Its selector replaces the comparator's
  `rendererExemptions` option, and each capability is its own violation, as the
  comparator's `renderers-stay-pure:<capability>` keys are today.
- `presentation-never-reaches-collection` has one violation: the gallery's
  fixtures script reaches `packages/cli/dist` by path, which the extractor
  records as a bundle. Neither the layer table nor the boundary script records
  this edge today. The exception's `via` accepts only that bundle: a run-time
  `loads`, `spawns` or `messages` relationship between the same pair would make
  the violation unexcepted, and the report would point at this entry.
- `no-dependency-cycles` passes. Its violation, if one appeared, would be a
  strongly connected component, keyed by `members`, its sorted member IDs.

The three capability rules are negative, so they are only as strong as
self-topology's capability scan. Their counts above are what the scan reports.
Once completeness metadata ships, a capability rule with no observed violation
reports inconclusive rather than pass until the extractor declares
`data.capabilities` complete, and an observed violation is enforced either way
(see [Soundness](#soundness-completeness-and-scope)).

### `cargo-dependencies.rules.yaml`

The crate rules move from `crateRules` in `layers.mjs`. `crateRules` has no
entry for `projections-engine`, `projections-engine-verified` or
`projections-rules-editor`, so the script never judges their dependencies; the
table gives each a row with the dependencies they have today, and
`missing: violation` makes the next crate without a row fail rather than slip
through the same way.

```yaml
format: projections.rules
version: 0

selectors:
  entities:
    local-crates:
      description: The crates of this workspace.
      kind: package
      data: {source: local}
  relationships:
    production:
      description: A normal or build dependency.
      kind: depends-on
      where: item.data.kinds.exists(k, k.kind != 'dev')
    development:
      description: A dependency for tests, examples and benchmarks only.
      kind: depends-on
      where: item.data.kinds.all(k, k.kind == 'dev')

tables:
  crates:
    description: >-
      The first-party crates each crate may depend on; `development` also
      applies to development dependencies. The extractor SDK's row comes before
      the extractors' glob that covers it, so the first matching row applies.
    key: data.name
    precedence: first
    columns: [production, development]
    rows:
      - {key: projections-engine, production: [projections-engine-verified]}
      - {key: projections-engine-verified}
      - {key: projections-extractor-sdk, production: [projections-engine]}
      # Extractors use only the extractor SDK and each other; their tests may
      # check extractions with the Engine and the default comparator.
      - key: 'projections-extractor-*'
        production: ['projections-extractor-*']
        development: [projections-engine, projections-comparator-default]
      - {key: projections-comparator-default, production: [projections-engine]}
      - key: projections-comparator-rules
        production: [projections-engine, projections-comparator-default, projections-rules-yaml]
        development: ['projections-*']
      - {key: projections-rules-yaml, production: [projections-engine]}
      - key: projections-rules-editor
        production: [projections-engine, projections-comparator-rules, projections-rules-yaml]
      - {key: projections-comparator-runtime}
      - {key: 'projections-example-*', production: [projections-extractor-sdk]}
      # The CLI runs extractors only through their public entrypoint, and
      # comparators only in the comparator runtime.
      - key: projections-cli
        production:
          - projections-engine
          - projections-comparator-runtime
          - projections-extractor-catalog
          - projections-extractor-sdk
          - projections-rules-yaml
        development: ['projections-*']

rules:
  - id: crates-use-public-sdks
    description: >-
      First-party crates use the same public SDKs as third parties: each crate
      has a row, and depends only on the first-party crates its row lists.
    enforcement: required
    only:
      scope:
        from: local-crates
        to: local-crates
      allow:
        - via: production
          to: {table: crates, columns: [production], missing: violation}
        - via: development
          to: {table: crates, columns: [production, development], missing: violation}
```

It passes today, across the 105 dependencies between local crates. Cargo records
whether a dependency is normal, build or development in the relationship's data
rather than its kind, so the two relationship selectors use one line of CEL
each; with them named, the rule reads like its npm counterpart.

### Other rules

- **Every public HTTP route has auth.** From the t3code exploration: over route
  entities, requiring an auth relationship or attribute. This illustrates the
  split in responsibility: the extractor emits whether a route is authenticated,
  and the rule judges it.

## Evaluator needs

The examples need four things from the evaluator beyond per-item CEL:

1. **Entity lookup.** Relationship rules judge their endpoints' `data` (a
   workspace's path, a unit's area). `only`, `never` and relationship `must`
   rules bind `from` and `to`, and `entity(id)` looks up any entity, in constant
   time.
2. **Tables.** Row lookup by glob, with overlapping and unreachable rows
   rejected when the file loads; column membership by glob; the lookup's
   missing-row behavior; and `tables.<name>.row(entity)` in CEL, all checked
   against the table's declared columns.
3. **Document rules.** Reachability for transitive `never`, strongly connected
   components for `no-cycles` and grouping for `same-value`, each bounded like
   comparator evaluation and each producing stable keys. Alongside the verdict,
   the evaluator reports each rule's coverage from the fields it read, and each
   named selector's matched count.
4. **Cross-projection joins (future).** Some rules join two extractions: whether
   extractors that run tools declare trust (the extractor catalog with
   self-topology's process facts), or whether every workflow action is locked (a
   workflow extraction with `actions.lock`). They need identity across schemas,
   which is an open question below.

## Surfaces

### In the projection step

- The step enforces every rule for each projection it extracts, writes the
  verification document beside the extraction in the run's artifact, and reports
  a failed verification as a failed check, separate from extraction failures.
- `inconclusive` outcomes and advisory violations are reported without failing
  the step, unless a strict setting says otherwise.
- Locally, running the same step reports the same outcomes, with human-readable
  output by default and `--json` for tooling.

### In the picture

Violations reach the renderer as item annotations. The protocol already supports
annotations with tones, and the shared kit renders them consistently alongside
change badges, so renderers don't have to invent anything new. Excepted
violations are drawn muted, with their reason in the detail card.

Violations describe the state of a revision, not a diff, so they remain visible
after a comparison animation finishes and don't compete with change emphasis.

### Around the picture

Hosts surface violations in three places:

- a count in the summary bar ("2 rule violations") that filters the view to
  violating items
- the rules broken by the selected item, with their messages, inside the detail
  card
- a dedicated list for whole-document violations that don't belong to a single
  item, like a dependency cycle or a missing requirement

An inconclusive rule explains what completeness or data is missing.

### Outside the view

- In VS Code, as the next section describes.
- The agent view tools (`current_view`) include the violations on screen, and
  the authoring skill teaches agents to write rules and their tests alongside
  custom projections.
- Opt-in pull request comments summarize the verification document: unexcepted
  violations first, then stale exceptions, then excepted violations, collapsed.

### In VS Code

The extension already edits and tests comparators; rules files get the same
support:

- **Schemas.** `*.rules.yaml` (format `projections.rules`) and
  `*.rules.test.yaml` (format `projections.rule-tests`) are registered under
  `yamlValidation`, beside `*.comparator.yaml` and `*.comparator.test.yaml`. The
  rules schema gives each body its own exception keys, so the editor flags a
  `to` under a `values` rule or an `entity` under a `never` rule as you type.
- **Language service.** The CEL language service comparator files have today
  (`src/rules-language.ts`, which runs `rules-editor.wasm`, built from the rules
  interpreter's own reader and checker) extends to rules files: completion of
  kinds, field paths, selector names, table columns and each body's exception
  keys from the projection's schema and latest extraction; type errors in
  `where` and `must` expressions; and hovers that show a selector's matched
  count and the rules that use a selector or table.
- **Rule tests in Test Explorer.** Rules test files are listed and run through
  the wiring comparator tests use (`src/comparator-tests/`).
- **Problems.** Each unexcepted violation is a problem anchored on its rule in
  the rules file, or on the entry that matched but did not accept it, with
  related locations at its evidence's source files. Its severity follows the
  rule's `enforcement`: an error for `fail`, a warning for `warn`. Stale and
  loose exceptions are warnings on their entries. A quick fix adds an exact
  exception with the violation's keys and an empty reason, the same rewrite the
  recording command makes, so the schema keeps asking until someone writes one.
  Like the command, it is offered only for a violation no entry matches, on a
  rule that takes exceptions.
- **Agents.** `current_view` and the language model tools include the violations
  of the projection on screen, with each rule's `outcome` and `enforcement` and
  each violation's exception state.

The extension already calls comparator CEL "rules": `rules-language.ts`,
`rules-service.ts` and the `projections-rules` diagnostic collection all serve
comparator files. Structural rules need their own diagnostic collection, and the
existing names should stop implying that comparator rules and structural rules
are the same thing, whatever name structural rules end up with.

### Comparisons

A comparison view can show violations from both revisions. Only violations
absent from the earlier revision are emphasized, while ones already there stay
muted. This replaces the hand-rolled violation bookkeeping in today's
self-topology comparator. It is presentation: whether the step passes depends
only on the revision it projected.

## Plan

1. **Completeness metadata.** Add per-kind and per-field completeness to the
   extraction contract and schemas, and update built-in extractors to declare it
   honestly (DI containers: complete for registrations; lockfile dependency
   graphs: complete for resolved packages; convention-based samples: partial).
   This pays off immediately because renderers and the Inspector can display
   coverage.
2. **Rule format and evaluator.** Define the rules schema (selectors, tables,
   the rule bodies, exceptions) and the rule tests schema, have
   `workspace-dependencies` and `cargo-dependencies` record `data.name`, build
   evaluation into the Engine with the four outcomes, stable violation keys and
   concrete counterexamples, and add conformance vectors matching the existing
   Engine test vectors.
3. **Projection step.** Enforce rules in the projection step, match exceptions,
   write the verification document, report violations from the Action as a
   failed check, and add the command that records and pays down exceptions.
4. **First rules.** Adopt the worked examples above on this repository, and
   retire only what they replace: the layer and crate tables in `layers.mjs`
   with the checks that read them (`checkLayers` and `checkCrate`), and the
   violation bookkeeping in the self-topology comparator. The rest of
   `check-boundaries.mjs` stays, including the manifest checks no example
   covers: local `file:` and `link:` dependencies and workspace paths that
   escape the repository, forbidden package scopes, `repository.directory`, the
   renderer and browser manifest rules, and every import check.
5. **Presentation.** Add violations to the renderer annotations, the summary
   bar, the detail card and a whole-document list in the Inspector and hosted
   view, and change impact to pull request comments and the viewer.
6. **VS Code.** Register the rules schemas, extend the CEL language service to
   rules files, run rule tests in Test Explorer, and report violations and
   exceptions in the Problems panel and to agents, as [In VS Code](#in-vs-code)
   describes.
7. **Escape hatch.** Choose Rego, GQL or Wasm rule modules based on real rules
   users couldn't express with the built-in bodies.

## Implementation notes

Implemented in #550 (evaluator, formats, schemas, identity versions), #558
(`projections enforce`, `check` steps, the projection step and the verification
document), #561 (this repository's rules, enforced in CI) and #566 (the viewer).
Where this proposal left a choice open, or the implementation differs, it is
recorded here.

- **Where rules run.** The evaluator is a module of the rules interpreter
  (`packages/comparators/rules/src/structural`), exported from `rules.wasm` as
  `projections_rules_enforce` and `projections_rules_test`, so every host runs
  it in the comparator runtime's sandbox under its fuel and memory bounds. There
  is no cost metering inside rules beyond the sandbox's fuel; a rule that
  reports more than 10,000 violations is an error.
- **Completeness (plan phase 1)** is not implemented: no extractor declares it.
  An extraction without a declaration counts as complete, and the verification
  document records `completenessDeclared: false`. Rule test cases can declare
  completeness, so `inconclusive` is tested.
- **Absence in `must`.** Rather than recording, per item, whether the result
  depended on an absent field, a failing `must` on a rule whose coverage is
  partial is inconclusive. Coverage counts every entity kind and field when an
  expression calls `entity(id)` or reads a relationship's `from` or `to`.
- **Type checking.** CEL expressions are parsed when the file loads, and every
  variable and qualified function they name is checked; fields are not typed
  against schema families, whose extractor `data` is mostly undeclared anyway.
- **Strictness.** An inconclusive rule's enforcement is `warn` (`fail` with
  `--strict`), so it is visible without failing; a rule whose outcome is `error`
  fails.
- **The verification document** adds `exceptions` (whether the exceptions are
  current, #460), per-rule `movedExceptions`, `pointer`, `takesExceptions`,
  `description`, `body`, `missing` and `error`, per-violation `reason` and
  `rejectedBy`, and each selector's `collection` and `description`.
  `unmatchedGlobs` entries are `{field, glob}`.
- **Identity versions and renames (#460)** are as described under
  [Matching](#matching) and
  [Recording and paying down](#recording-and-paying-down).
- **Rule tests** take extractions inline only.
- **Exit status.** `projections enforce` exits 0 for `pass` and `warn` and 1 for
  `fail`.
- **The projection step** is the GitHub Action: it projects only the commit the
  job checked out and never compares. `show --all` carries each verification
  document and the Action writes it beside the extraction, fails the job
  (`enforce: true` by default) and annotates violations.
- **First rules.** The layer table and crate rules moved into the rules files,
  and `tools/scripts/check-boundaries/layers.mjs` reads them from there rather
  than being deleted, so the fast local check and the projection step judge one
  table. The self-topology comparator keeps its violation bookkeeping, which
  powers the comparison view's emphasis, until the comparison surface below
  replaces it. The Engine's untyped JSON in `src/presence`, new since this
  proposal was written, is recorded as an exception.
- **The viewer** (#566) verifies single-revision views: violating items are
  marked, the summary bar counts and filters them and opens the document-level
  violations and rules not judged, and the detail card lists an item's broken
  rules. Violations of a `no-cycles` component or a `same-value` rule count as
  document-level.
- **Not yet built**: change impact for selectors and tables; violations in
  comparisons (from both revisions, new ones emphasised) and in pull request
  comments beyond the Action's summary; picking up a saved artifact's
  verification document in the viewer; agents' `current_view`; VS Code support
  beyond schema registration (plan phase 6); the escape hatch (phase 7).

## Open questions

- **A new part to learn.** New users already have three concepts (extractor,
  comparator, renderer). Should rules be a fourth top-level part next to them,
  or live inside an existing one? The extra conceptual weight is why the
  assertions proposal was shelved, and it is the main trade-off here.
- **Ownership.** Should a rules file belong to one projection, or bind to a
  domain model (like `architecture/v0`) so any projection sharing that shape can
  reuse it?
- **Strictness.** Should `inconclusive` fail the step by default? Probably not
  locally, and configurable in CI, so partial extractors don't turn every
  pipeline red.
- **Rule location and trust.** Rules are read from the commit being projected.
  Should hosted views, like they do for comparators, show a pull request's
  violations under the base revision's rules?
- **Cross-projection rules.** Some valuable rules span projections ("every
  service in the architecture projection has a database in the schema
  projection"). Is that in scope, and how would identity join across schemas?
- **Inputs as part of the claim.** Should a rule be able to require specific
  extraction inputs (profiles, targets), so "holds under `production`" is
  enforced rather than incidental?
- **Performance.** Graph rules on large extractions need bounds, much like the
  cost metering that bounds comparator rules today.
- **Where violations show.** Their own check run, the step summary, or
  annotations on the files the rules point at (an open question in the companion
  proposal too).
- **Two meanings of enforcement.** A rule's `enforcement` key in the rules file
  sets its level (`required` or `advisory`), and the verification document's
  `enforcement` is the CI result (`pass`, `warn` or `fail`), which the document
  pairs with `level`. Should the rules file's key become `level` too, so one
  word names one thing?
