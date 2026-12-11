---
description: "A Go module's HTTP routes and what each reaches (go-request-flows)"
---

# Go request flows — `go-request-flows`

Each HTTP route a Go module registers, and what its handler and middleware
reach: the module's own functions, package by package, down to the databases,
caches, queues and outside services where the flow leaves the module. Read with
`go/types` by the shared [Go helper](../go-support) (`flows` mode, Go standard
library only) and the project's own Go toolchain; the application never runs.
Drawn with the [architecture](../../renderers/graph/README.md) presentation.

```json
{
  "extractor": "go-request-flows",
  "renderer": "architecture",
  "inputs": { "module": "services/api" },
  "execution": {
    "timeoutMs": 600000,
    "environment": ["HOME", "GOCACHE", "GOMODCACHE"]
  }
}
```

Inputs `module`, `patterns`, `goPath` and `goHelperPath`, the requirements (Go
1.24 or newer, `--trust`) and cache handling are those of
[Go support](../go-support/README.md); `module` and `patterns` behave as in
[Go public API](../go-public-api/README.md). `detail` is `auto` (the default),
`functions` or `packages`: `auto` draws each package's functions up to
`MAX_FUNCTIONS` (400) and only packages beyond.

## What it extracts

- **Routes** (`route`, `route:<METHOD> <path>`): every registration through
  `net/http` (`Handle`, `HandleFunc`, Go 1.22 `"GET /items/{id}"` patterns, the
  default and custom `ServeMux`), chi, gorilla/mux, gin, echo and fiber, with
  the prefixes of groups, sub-routers, mounts and `http.StripPrefix` applied,
  and `data.method`, `data.path`, `data.framework`, `data.handler`,
  `data.middleware` (statically visible, in order) and `data.reaches` (the sinks
  the route reaches). A method-less registration is `ANY`. Routes sharing their
  leading path segments (`/api/v1/items`) are grouped in a `module` boundary.
- **Components** (`handler`, `middleware`, `function`, `func:<full name>`): the
  route handlers and middleware, and the functions each package is entered by,
  inside a `package` boundary. A function's calls within its package are folded
  into it, and a function that reaches no sink is left out unless it handles a
  route.
- **Sinks** (`database`, `cache`, `search`, `storage`, `queue`, `http-api`,
  `grpc-service`, `cloud-service`, `mail`): where flows leave the module, named
  by what they reach (`PostgreSQL`, `Redis`, `api.payments.example`, `AWS S3`)
  with `data.clients` (`database/sql`, `GORM`, `go-redis`). A generic SQL client
  names the database the module's drivers name when they name one.
- **Calls** (`calls`): route to handler (`data.role`), function to function
  across packages, and function to sink (`data.sink`, the sink's kind).

Route discovery follows router values through variables, struct fields,
parameters, results and module interface methods (a flow-insensitive points-to
analysis), so routes registered in `func routes(r chi.Router)` get the prefix of
every router passed there. Flows follow static calls, function values the code
refers to, closures, and interface calls resolved to every module type that
implements the interface (class hierarchy analysis). The helper visits each
package as it is type-checked and keeps only a summary of it, so memory stays
bounded on large modules. `metadata.limitations` lists what it can't see.

## Explore

`projections explore` proposes it for each Go module (the root one, and each
below it with `module` set) with a non-test source that imports chi,
gorilla/mux, gin, echo or fiber, or imports `net/http` and registers a handler
(`serves_http`, a text check).

## Tests

Unit tests cover inputs, relevance and package detail with a fake helper.
`PROJECTIONS_NATIVE_ECOSYSTEMS=1 cargo test -p projections-cli --test native_tools native_go_request_flows`
runs the helper over `tests/fixtures`: one module per router library, and the
`shop` service before and after a change. The fixtures `replace` the router and
client modules with synthetic stand-ins in `tests/fixtures/stubs`, so they load
offline with an empty module cache.
