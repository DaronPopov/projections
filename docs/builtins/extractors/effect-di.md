# Effect dependency injection

`effect-di` reads an Effect 3 TypeScript project and maps services, Layer
registrations, and each implementation's typed requirements. The
[dependency-injection renderer](../renderers/dependency-injection.md) shows
changes in wiring and lifetime across revisions.

<!-- generated: facts -->

- ID: `effect-di`
- Extraction schema:
  [`architecture/v0`](../../reference/schemas/architecture.md)
- Drawn by default with:
  [`dependency-injection`](../renderers/dependency-injection.md)
- Needs `--trust`: No (`none`)
- Default timeout: 3 minutes (`execution.timeoutMs` 180000)
- Suggested when the repository has: `package.json`, `**/package.json`

<!-- end generated: facts -->

Run your package manager's install first. The extractor uses the project's
installed TypeScript 5 or 6 compiler and Effect declarations. It reads source
and types without importing the application or running a Layer.

```sh
projections explore
projections init effects --extractor effect-di
```

Explore looks for a direct `effect` dependency in `package.json`. The extractor
uses the root TypeScript configuration by default. Set `inputs.tsconfig` to the
repository-relative configuration for a workspace package or to narrow the files
under analysis.

## What it reads

- Layer output types identify services. A service is keyed by its tag's
  identifier (`Context.Tag('orders/Database')` is `orders/Database`), from
  `Context.Tag`, `Effect.Tag`, `Context.Reference`, `Effect.Service` and
  `Context.GenericTag`. A tag the project declares is a service even when no
  Layer provides it, and two tags for one type are two services. Input types
  become dependency edges.
- `Layer.merge`, `mergeAll`, `provide`, and `provideMerge` reveal the
  participating Layers and retain their individual requirements after
  composition. Layers held in variables and static class properties are
  followed; an instance property is a Layer of its own for each instance. An
  `Effect.Service` class's `Default` is named for its class (`Orders.Default`)
  and brings the `dependencies` the class lists.
- Explicit `Effect.provide` calls identify provision sites. Separate sites get
  separate registrations even when they reuse the same Layer. A registration is
  identified by its site and service, not its implementation, so providing a
  different Layer at the same site reads as the same registration with a new
  implementation.
- Within a site, Effect builds a Layer once however often the composition
  reaches it (`Orders.Default` twice is one Layer). `Layer.fresh` builds what it
  wraps in a memo map of its own each time it is reached, so its Layers are
  transient and shared only with each other within that build.

The lifetime comes from where and how a Layer is provided. A provision at module
top level runs once, as does one in a function the project calls exactly once,
directly from such code (a `main` bootstrap), so its Layers are singletons. A
provision in any other function, such as a request handler passed to a server,
an exported function the project never calls itself, or a method, runs on every
call, so its Layers are scoped to that call. A Layer that acquires a resource
with a finalizer (`Layer.scoped`, an `Effect.Service` with `scoped`) keeps its
lifetime, and the registration records the constructor as `resourceScope`.

The graph describes statically visible wiring. Where a factory or an expression
hides the internal graph, the extractor shows its typed Layer boundary. Runtime
branches and calls that construct Layers dynamically may add wiring outside what
the compiler can resolve. A program that an HTTP router runs per request reads
as provided once when its provision is outside any function.

When a Layer's services don't resolve (`any`, `unknown` or a type parameter only
its callers resolve, for example because a tag's import is missing), or a value
given to `Effect.provide` or composed into a Layer doesn't resolve at all, the
extraction warns at the first TypeScript error that explains it rather than
leaving it out silently.

## Inputs

<!-- generated: inputs -->

| Input      | Meaning                                                                 |
| ---------- | ----------------------------------------------------------------------- |
| `tsconfig` | TypeScript configuration path; defaults to the project's tsconfig.json. |

<!-- end generated: inputs -->

## Start from this definition

<!-- generated: definition -->

```json
{
  "extractor": "effect-di",
  "id": "effect-di",
  "renderer": "dependency-injection",
  "title": "Effect dependency injection"
}
```

<!-- end generated: definition -->
