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

- Layer output types identify services, including classes declared with
  `Context.Tag` and `Effect.Service`. Input types become dependency edges.
- `Layer.merge`, `mergeAll`, `provide`, and `provideMerge` reveal the
  participating Layers and retain their individual requirements after
  composition.
- Explicit `Effect.provide` calls identify provision sites. Separate sites get
  separate registrations even when they reuse the same Layer.
- `Layer.fresh` marks a transient registration. `Layer.scoped` and local
  provision sites are shown as scoped. Other Layers are shown as singleton
  within their composed graph, where Effect memoizes Layer construction.

The graph describes statically visible wiring. Where a factory or an expression
hides the internal graph, the extractor shows its typed Layer boundary. Runtime
branches and calls that construct Layers dynamically may add wiring outside what
the compiler can resolve.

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
