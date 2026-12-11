# NestJS dependency injection

This extractor maps the modules, providers, and controllers of a NestJS
application—including each provider's scope and which provider satisfies every
dependency across module imports—exactly as Nest's container resolves them.
Compared across a pull request, it shows which providers were added, removed, or
rewired, and whether any scope changed.

<!-- generated: facts -->

- ID: `nestjs-di`
- Extraction schema:
  [`architecture/v0`](../../reference/schemas/architecture.md)
- Drawn by default with:
  [`dependency-injection`](../renderers/dependency-injection.md)
- Needs `--trust`: When it runs ecosystem tools or repository code
  (`when-executing-tools`)
- Default timeout: 3 minutes (`execution.timeoutMs` 180000)
- Suggested when the repository has: `**/*.module.ts`

<!-- end generated: facts -->

## When to use it

Use this extractor in NestJS applications where edits to `providers`, `imports`,
and `exports` shape what every class receives. It makes it easy to spot a new
provider and its dependencies, a `useClass` swapped behind an abstract class, a
provider turning request-scoped (and pulling every dependent into per-request
instantiation along with it), or a token now resolving from a different module.
Because it queries Nest's own container composition, you see the resolved graph
rather than a static parse of decorators.

`projections explore` proposes it only when a `package.json` depends on
`@nestjs/core` or a file beside the `*.module.ts` files calls `NestFactory`, so
an Angular application's `@NgModule` files don't suggest it. When it can't tell
which file bootstraps the application (none beside the modules or in their
package calls `NestFactory`, or several do), the proposal needs `inputs.entry`,
and judges what is installed by the package that holds the modules, where the
extractor looks once `inputs.entry` is set. An adopted definition's own
`inputs.entry` or `inputs.module` names the application instead.

Loading your application's modules executes import-time code, so extraction
requires `--trust` (see [What it reads](#what-it-reads)). For .NET use
[`dotnet-di`](dotnet-di.md), and for Spring Boot use
[`spring-di`](spring-di.md)—all three emit the same model.

## What it reads

In most repositories, it works out of the box with no extra configuration:

- **The root module** is discovered from your bootstrap file (`src/main.ts`, or
  the single source file calling `NestFactory`) via `NestFactory.create`,
  `createApplicationContext`, or `createMicroservice`. The bootstrap file may
  import the root module by a relative path or through a tsconfig `paths` or
  `baseUrl` alias (`@app/app.module.js`, `src/app.module.js`), with a `.js`
  specifier naming its `.ts` source as TypeScript resolves it. Use `entry` to
  point at a different bootstrap file, or `module` to name the root module
  directly (`apps/api/src/app.module.ts#AppModule`) in a monorepo with multiple
  apps.
- **The project's own toolchain** must be installed in the checkout: Node.js 20
  or newer, `typescript` (5.x or 6.x), and `@nestjs/core` (9.3 or newer).
  Projections bundles neither, so run your package manager's install first. Each
  revision a comparison reads installs its own packages from its lockfile, so
  `explore` and `doctor` also judge these by the versions the last commit's
  `package.json` files and lockfile install: an upgrade made only in the working
  tree stays a need until it is committed. Source files are transpiled as they
  load using the compiler options from `tsconfig` (defaulting to the nearest one
  to the root module), and each loads as Node runs it: as CommonJS, or as a
  native ES module in a package whose `package.json` sets `"type": "module"` (or
  as an `.mts` file), keeping `import.meta` and top-level `await`. Loading an
  application that runs as native ES modules needs Node.js 22.15 or newer.
- **The repository's own packages** the application imports load through their
  `package.json` entry points, as Node resolves them. When an entry point is
  build output that isn't committed (a `dist/` SDK, or a napi-rs package's
  native build), every revision needs that package built first:
  `projections explore` lists it as a `build` need, as it does for
  `typescript-public-api`, and names the toolchain a native build needs. Declare
  a prepare step that builds it, or map it to its sources with tsconfig `paths`.
- **Nest's preview mode** composes the root module via
  `NestFactory.createApplicationContext(root, {preview: true, snapshot: true})`,
  scanning modules and resolving dependencies without instantiating providers or
  invoking factories. Your bootstrap file (`app.listen`) never runs, though
  importing modules still executes top-level code, decorators, and dynamic
  module factories (`ConfigModule.forRoot(...)`)—which is why `--trust` is
  needed.
- **Or a file.** Pass `snapshot` to load a previously exported extraction with
  nothing executed and no `--trust` required.

Each provider or controller in a module becomes a `service` (its token within
that module), a `registration` (its scope and kind: `class`, `value`, `factory`,
or `alias` for `useExisting`), and an `implementation` (the class or factory
function). Dependencies come from Nest's serialized graph—the same data Nest
Devtools inspects—so every constructor, property, and factory injection points
to the exact provider Nest resolved across imports and re-exports. Each
dependency is identified by the token it requests (and its occurrence, when a
constructor requests one token twice) or its property's key, never its position,
so adding a parameter to a base class many services inherit adds one dependency
per service rather than changing every later one. Modules are also captured as
entities with their declared `imports` and provided services. By default
(`include: application`), the graph keeps your application's modules plus the
framework providers they inject directly, but not what those inject in turn (an
injected `@nestjs/bullmq` queue, but not its options or their configuration);
set `include: all` to include every Nest-internal provider as well.

## Options

<!-- generated: inputs -->

| Input      | Meaning                                                                                    |
| ---------- | ------------------------------------------------------------------------------------------ |
| `entry`    | Bootstrap file calling NestFactory; default src/main.ts or the one file that does.         |
| `include`  | application (default: application modules and the framework providers they inject) or all. |
| `module`   | Root module as <file>#<class>, instead of the bootstrap file's.                            |
| `snapshot` | Pre-exported DI state.                                                                     |
| `tsconfig` | tsconfig.json path; default the nearest to the root module.                                |

<!-- end generated: inputs -->

Its relevance hints, the files whose changes `projections explore --sweep`
samples, cover the whole application: `**/*.ts`, `package.json` and
`tsconfig*.json` files under the `tsconfig`'s directory when that input is set.
Otherwise they cover the directory holding the bootstrap file's `src` (and the
root module's), wherever the file sits in `src`. So an `entry` of
`server/src/workers/api.ts` hints all of `server`: the modules, providers and
services its root module reaches, not only `server/src/workers`.

## What a comparison shows

The [`dependency-injection`](../renderers/dependency-injection.md) renderer
combines each provider's token, registration, and implementation into a single
card. A line style indicates scope—solid for default singleton, dashed for
request-scoped, dotted for transient—with solid arrows for injections and dotted
alias arrows for `useExisting`:

- **Added or removed providers** appear alongside their dependencies.
- **Scope changes** appear as lifetime updates
  (`Lifetime Transient → Singleton`). Nest's scope bubbling shows up clearly:
  when a provider turns request-scoped, every default-scoped provider that
  injects it becomes request-scoped too, with an accessible label noting that
  Nest overrode its declared lifetime.
- **Swapped implementations** behind an unchanged token (such as
  `useClass: StripeGateway` to `AdyenGateway`) are called out on the card while
  leaving callers untouched.
- **Added, removed, or rewired dependencies** are listed right on each card by
  target.

The summary bar tallies services, registrations, implementations, modules,
dependencies, and aliases with their deltas, then summarizes changes on cards
present in both revisions (lifetimes, implementations, and service types).
Clicking any count filters to the matching cards. Comparisons open in Diff mode
and also support Side by side, Animated, and Swipe views. The graph fits the
frame automatically unless text would shrink below 8 px, in which case large
apps open at a readable size near the root with pan and zoom controls.

## Start from this definition

<!-- generated: definition -->

```json
{
  "extractor": "nestjs-di",
  "id": "nestjs-di",
  "renderer": "dependency-injection",
  "title": "NestJS dependency injection"
}
```

<!-- end generated: definition -->

## Limitations

- Because factories are never invoked, a `useValue` or `useFactory` provider's
  runtime class is recorded only when it is already known at composition time.
- Enhancers attached via decorators (`@UseGuards`, interceptors, pipes, filters)
  and middleware are not container registrations, whereas providers bound to
  `APP_GUARD` and similar tokens are included.
- Services are scoped to their owning module, so moving a provider to another
  module appears as a removal and an addition. A class token from a package
  (`node_modules`, NestJS's own included) always carries its package, as in
  `class:ApiKeyController@@acme/api-keys`, so it never shares an ID with an
  application class, and its ID doesn't change when the package moves its files.
  An application class token is its class name, falling back to its file path
  only when another kept class has the same name. Classes the extraction doesn't
  keep (a library module's, under `include: application`) never count, so adding
  a dependency with a same-named class doesn't rename your services.
- Nest makes up some tokens on every boot, so they're identified by what doesn't
  change, and extracting the same commit twice gives the same IDs. A class that
  `mixin()` renames to random hex digits (such as the options holder
  `BullModule.registerQueue` adds for each queue) is identified by the name it
  was declared with. A string token's random part (21 hex digits or a UUID, such
  as a `ConfigurableModuleBuilder` without a `moduleName` puts in its options
  token) is replaced by the name of the module that registers it:
  `CONFIGURABLE_MODULE_OPTIONS[QueueModule]`. Several alike in one module are
  numbered `#1`, `#2` in the order the module registers them, so reordering them
  there renumbers them, and one whose ID another token in a module that
  registers it already has (a class declared with a mixin's name) is numbered
  on.
- Each source file is compiled on its own, as with `isolatedModules`, so in an
  application that runs as native ES modules, a type (an interface or type
  alias) that a decorated constructor or property names must be imported with
  `import type`. Otherwise Node fails with "does not provide an export named",
  and the extraction error says how to fix it. TypeScript reports the same
  import as an error (TS1272) when `isolatedModules` is on.
- Yarn Plug'n'Play is not supported (use `nodeLinker: node-modules` with Yarn).
- Nest's preview mode omits a few edge-case injections (such as property
  injection inside a request-scoped subtree); the extractor fills those in using
  Nest's lookup rules and marks them `derived`.

## Related

- [`dependency-injection`](../renderers/dependency-injection.md) is the renderer
  that draws this graph.
- [`dotnet-di`](dotnet-di.md) and [`spring-di`](spring-di.md) produce the same
  model for .NET and Spring Boot.
- [`typescript-public-api`](typescript-public-api.md) uses the same installed
  TypeScript toolchain.
- [The default comparator](../comparators/default.md) compares extractions
  across revisions.
- [One model for dependency injection](../../models/dependency-injection-model.md)
  explains how different containers map onto services, registrations, and
  implementations.

## How it works

See the [package README](../../../packages/extractors/nestjs-di/README.md) for
details on preview mode and how each provider kind is modeled.

## Build your own

Consider writing a custom extractor when Nest's container is not the composition
you need to review:

- **Another container**, such as InversifyJS, tsyringe, Angular injectors, or a
  hand-rolled composition root. Emit the same services, registrations, and
  implementations using the `dependency-injection/v0` vocabulary to reuse this
  renderer.
- **Facts the container does not track**, like the HTTP routes each controller
  serves, which guards and interceptors apply to them, or team ownership per
  module.
- **No code execution**, if CI cannot load your app under `--trust`. Export the
  graph from a test and load it via `snapshot`, or write a static extractor that
  reads module metadata from source.

Check the built-in options first: `module` and `entry` pick the application,
`include` widens or narrows the graph, and `snapshot` imports test-generated
exports. To flag specific changes—like a provider turning request-scoped—keep
this extractor and add a comparator file; to group cards by module, write a
custom renderer.

**In VS Code**, open the Projections view, choose **+ New Projection…**, and
select **Write a custom extractor, renderer or comparator** › **Custom
extractor** (or **Custom extractor and renderer**). Pick a language—your
repository's toolchain, Node.js (`extract.mjs`), Python, or Go—to scaffold the
definition and a starter extractor under `.github/projections/<id>/`, paired
with the built-in graph renderer. You can also choose **Ask an agent to write
it** and describe what you want to see.

**With the CLI**, scaffold a new extractor while keeping the
`dependency-injection` renderer:

```sh
projections init <id> --language node --renderer dependency-injection
```

Run `projections show -p <id> --trust` while you iterate—an open projection tab
picks up your uncommitted edits ("Your edits") and flags stale results, and the
Testing view runs your projection's checks. Walk through
[Write your first extractor](../../guides/first-extractor.md) to get started,
and check [Extraction schema](../../guides/schemas.md#extraction-schema) for the
output format.
