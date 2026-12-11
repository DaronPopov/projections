# Go request flows

This extractor shows a Go HTTP service by its entry points: each route the
module registers, the handler and middleware that serve it, the module's own
functions those reach package by package, and the databases, caches, queues and
outside services where each flow leaves the module. Compared across a pull
request, it shows a new route, a handler that now writes to a different store,
or a route that newly calls an outside API.

<!-- generated: facts -->

- ID: `go-request-flows`
- Extraction schema:
  [`architecture/v0`](../../reference/schemas/architecture.md)
- Drawn by default with: [`architecture`](../renderers/graph.md)
- Needs `--trust`: When it runs ecosystem tools or repository code
  (`when-executing-tools`)
- Default timeout: 10 minutes (`execution.timeoutMs` 600000)
- Suggested when the repository has: `go.mod`, `**/go.mod`

<!-- end generated: facts -->

## When to use it

Use it on a Go module that serves HTTP with `net/http`, chi, gorilla/mux, gin,
echo or fiber, when you want to review what a change does to its request paths
rather than reading the call sites. It reads the program the way the compiler
does (`go/types`), so a route registered in a helper function, a group or a
mounted sub-router gets its full path, and a handler reached through an
interface leads to the types that implement it. Nothing runs the application.

Extraction requires `--trust` (see [What it reads](#what-it-reads)). For the
module's exported API use [`go-public-api`](go-public-api.md); for the tables
its ORM models declare, [`go-orm-schema`](go-orm-schema.md).

## What it reads

The extractor loads every package matched by `patterns` (default `./...`) in one
Go module, the repository root unless `module` names its directory, exactly as
[`go-public-api`](go-public-api.md#what-it-reads) does: the project's own Go
toolchain (1.24 or newer) runs `go list -export -compiled -deps`, and a small
standard-library helper shipped with Projections type-checks the matched
packages from source. It needs the same environment (`HOME`, and your module
cache or vendored dependencies) and has the same ten-minute default timeout.
Each package's syntax is summarized as soon as it is checked and then dropped,
so memory stays bounded on large modules.

`projections explore` proposes it for each module, the root one and each below
it (with `module` set), with a non-test Go source that imports chi, gorilla/mux,
gin, echo or fiber, or imports `net/http` and registers a handler: a cheap text
check, made before anything is loaded.

- **Routes** are found where the code registers them: `http.Handle`,
  `HandleFunc` and a `ServeMux`'s (with Go 1.22 `"GET /items/{id}"` patterns),
  chi's `Get`, `Post`, `Method`, `Route`, `Group`, `With` and `Mount`,
  gorilla/mux's `HandleFunc(...).Methods(...)`, `Path`, `PathPrefix` and
  `Subrouter`, gin's and echo's verbs, `Any`, `Handle`, `Add`, `Match` and
  `Group`, and fiber's verbs, `All`, `Add`, `Group`, `Route` and `Mount`. Router
  values are followed through variables, struct fields, function parameters and
  results, and module interface methods, so a route registered in
  `func routes(r chi.Router)` gets the prefix of every router passed there, and
  a router mounted with `http.StripPrefix` gets the prefix it strips. A route
  without a method is `ANY`; a path that isn't a constant shows the expression
  in braces.
- **Middleware** is listed per route in order: a router's `Use`, a group's or
  `With`'s, the handlers before (gin, fiber) or after (echo) a route's handler,
  and a wrapper applied inline (`auth(listItems)`).
- **Handlers kept for later** are followed across the module: a route whose
  handler is a struct field (`routes.Hosted`) or a package variable, or a call
  to a function-typed field (`routes.Authenticate(inner)`, a middleware), gets
  every handler the module stores there, in any package. A constructor that
  returns an `http.Handler` handles with what it returns, and one returning a
  module type that serves HTTP with that type's `ServeHTTP`.
- **Flows** follow static calls, function values the code refers to (a method
  value or callback counts as a call, and a closure as part of the function that
  writes it), calls through the module's own interfaces, resolved to every
  module type that implements them, and calls through a field or package
  variable (`g.Reports.ServeHTTP(w, r)`, `g.Audit(ctx, event)`) or a handler a
  constructor returns, to what the module stores there. A flow ends where it
  calls a client: `database/sql`, sqlx, pgx, GORM, xorm, bun, ent, MongoDB and
  other databases, Redis and Memcached, Elasticsearch and OpenSearch, a
  `net/http` client, a gRPC client (a generated stub, or `Invoke`), the AWS,
  Google Cloud and Azure SDKs, Kafka, NATS, RabbitMQ and other queues, and SMTP.
  A SQL client's database is named by the module's driver (`github.com/lib/pq`
  makes it PostgreSQL), an HTTP client's by the host of the URL its call's
  arguments, or else the calling function, or else its package, spell as a
  constant, and a gRPC client's by its service.

## What it draws

Only direct relationships, never paths: a route calls its handler and
middleware, a function calls another, reads or writes a store, calls an outside
service, or is gated by a feature flag. So a shared helper that gains a write is
one new `writes` arrow, not a new path for every route that reaches the helper.

Each route is a card (`GET /api/items/{id}`), grouped in a boundary with the
routes that share its leading path segments (`/api/items`). Each package is a
boundary around its functions that routes reach: the handlers and middleware,
and every function called from another package or from more than one function. A
function with exactly one caller in its own package is folded into that caller,
so a private chain is one card, unless the caller would fold in more than eight
(a dispatcher, whose callees stay cards of their own). Each card lists what it
folds in (`data.folds`), so a private helper added or removed shows as a change
to the card that owns it. Whether a function is drawn never depends on what it
reaches. Sinks are cards named by what they reach (`PostgreSQL`, `Redis`,
`api.payments.example`); arrows into a store are `reads` or `writes` by the
client method called (`QueryContext` reads, `ExecContext` writes), and into an
outside service `calls`, each with the sink's kind. Feature flags checked
through LaunchDarkly, OpenFeature, Unleash, GrowthBook, Split, ConfigCat,
Flagsmith or PostHog are `flag` cards, with a `gated-by` arrow from the function
whose call names the flag's key, also through the module's own wrapper.

A module with a flag system of its own names its checks in `flagChecks`, each by
its name relative to the module: `internal/flags.(*Flags).Enabled` for a method
with a pointer receiver, `internal/flags.Flags.Enabled` for a value receiver and
`internal/flags.Enabled` for a function (a function in the module's root package
keeps its full import path). The first string parameter of each is the flag's
key, after any context, so a call that passes a constant there is gated by that
flag, as is a call through a wrapper that passes its own parameter on. The
check's body doesn't matter, so a method that asks a function it was given
(`rollout func(ctx context.Context, flag string, user int64) bool`) works as
well as one that reads a map:

```json
{
  "inputs": {
    "flagChecks": [
      "internal/featureflags.(*Flags).Enabled",
      "internal/auth.(*Service).rolloutEnabled"
    ]
  }
}
```

A route lists its method, path, router library, handler and middleware. What
each route reaches is derived from the arrows into `metadata.reaches`, a fact
rather than a change of its own. Functions are drawn however large the module
is, since a change to which functions call what is the change a review needs; in
a large comparison the renderer collapses what didn't change. Set `detail` to
`packages` for an overview with each package one card and the relationships
between packages: a comparison at that level shows only the relationships
between packages that appear or disappear, so most changes inside a package
don't show.

## Options

<!-- generated: inputs -->
<!-- prettier-ignore -->
| Input | Meaning |
|---|---|
| `detail` | functions (the default) or packages: draw each package's entry functions, or only its packages, an overview in which a comparison shows only the relationships between packages that change. |
| `flagChecks` | The module's own feature-flag checks, by name relative to the module (`internal/flags.(*Flags).Enabled`, `internal/flags.Enabled`): each function's first string parameter is the flag's key, so a call passing a constant there, also through the module's own wrappers, is gated by that flag. |
| `goHelperPath` | Optional compatible helper executable. |
| `goPath` | Go executable. |
| `module` | Module directory (holding go.mod), relative to the repository root; default the root. |
| `patterns` | Go package patterns, relative to the module; default ["./..."]. Flows are followed only through the packages they match. |

<!-- end generated: inputs -->

Build a `goHelperPath` helper with the project's own Go
(`cd packages/extractors/go-support/helper && go build -o <destination> .`): it
reads the export data that Go writes for each dependency, and a helper built
with an older Go than the project's can't, so the extraction fails saying to
rebuild it.

## What a comparison shows

The [`architecture`](../renderers/graph.md) presentation animates the change:

- **A new route** appears with the handler and functions it brings, and the
  arrows to what they reach.
- **A route that reaches something new** shows the one arrow that changed: a
  handler now calling the payments client (with the client and
  `api.payments.example` it brings), or a shared helper that now writes to the
  database. The routes reaching it are unchanged; `metadata.reaches` says which
  now reach what.
- **A handler that writes to a different store** moves its `writes` arrow from
  one sink to the other.

In a large comparison, unchanged package and route boundaries collapse into
summary cards, while every boundary that holds a change, or that a changed arrow
touches, stays open.

## Start from this definition

<!-- generated: definition -->

```json
{
  "execution": {
    "environment": [
      "HOME",
      "USERPROFILE",
      "APPDATA",
      "LOCALAPPDATA",
      "GOPATH",
      "GOCACHE",
      "GOMODCACHE"
    ]
  },
  "extractor": "go-request-flows",
  "id": "go-request-flows",
  "renderer": "architecture",
  "title": "Go request flows"
}
```

<!-- end generated: definition -->

## Limitations

- Routes registered by reflection, from configuration, or through router
  libraries other than these six aren't found, and paths built at run time show
  as expressions.
- Router values are followed without regard to order, so a router passed to the
  same function from two places gets both prefixes, and middleware added with
  `Use` applies to every route of its router (below its prefix, for fiber)
  wherever it was registered.
- Flows don't follow reflection, or calls through a function-typed local other
  than to the module functions assigned to it, and treat every closure and
  referred-to function as called; a field, package variable, function parameter
  or constructor result holds everything the module ever stores, passes or
  returns there; a call's `reads` or `writes` is told by the client method's
  name, and an unrecognized one only `calls`; interface calls reach every module
  type that implements the interface in the packages the `main` packages serving
  the routes import (anywhere, in a module without one), so a flow may include
  an implementation a request never takes.
- A package whose name ends in `test` (`storetest`, as `net/http/httptest`) is
  taken as test support and skipped, and a URL on this machine (`localhost`,
  `127.0.0.1`, `::1`) never names an outside service: a call there is drawn as
  `Outbound HTTP`, never named after an outside host its package names
  elsewhere.
- A flow is followed only through the packages `patterns` matches; a client
  library not listed above isn't a sink, so its calls end the flow unseen.
- Build tags and the host platform decide which files are loaded, and every
  revision must load and type-check, as for [`go-public-api`](go-public-api.md).

## Related

- [`architecture`](../renderers/graph.md) is the presentation that draws it.
- [`go-orm-schema`](go-orm-schema.md) draws the tables the ORM models declare,
  and [`go-dependencies`](go-dependencies.md) the modules the service depends
  on.
- [`rails-routes`](rails-routes.md) and [`phoenix-routes`](phoenix-routes.md)
  list the routes of Rails and Phoenix applications.

## How it works

See the
[package README](../../../packages/extractors/go-request-flows/README.md) for
the model, and [Go support](../../../packages/extractors/go-support/README.md)
for the helper, the toolchain and caches.

## Build your own

Consider a custom extractor when your service registers routes some other way (a
generated router, a framework not listed here) or when you want flows at a
different grain, such as one card per database table. The
[Go extractor SDK](../../../packages/extractors/sdk-go/README.md) writes the
extraction from Go, and [create a projection](../../agents/create-projection.md)
walks through the rest.
