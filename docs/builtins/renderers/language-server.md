# Language server

This renderer presents a language server as a feature map: one card per feature
area for what it offers an editor beyond standard LSP, with the standard LSP
methods it advertises shown more quietly below. Each method shows who starts it,
whether it waits for an answer, and what it carries. Across a pull request, it
answers "what did this change add, remove, or modify in the contract the editor
extension relies on?"

<!-- generated: facts -->

- Name: `language-server`
- Draws: [`graph/v0`](../../reference/schemas/graph.md)
- Comparison modes: Diff, Side by side; a comparison opens in Diff
- Package: `@githubnext/projections-renderer-language-server`

<!-- end generated: facts -->

## When to use it

Use this renderer for a language server's editor-facing contract: its custom
requests and notifications (such as `fsharp/signature` or `test/discoverTests`),
the notifications it pushes to the editor, and the standard LSP methods it
advertises. It works well for extractions collected from a running server by
sending `initialize` and enumerating the handlers registered with its JSON-RPC
framework. There is no built-in extractor for this yet, so you will need a
custom extractor that produces the format described below. For a server's public
API as a library, use [`api`](api.md).

<!-- generated: extractors -->

No built-in extractor uses it by default; name it in `renderer`.
<!-- end generated: extractors -->

## What it draws

- **Feature areas.** Each area gets its own card, grouped by the feature the
  extraction declares for a method (`data.feature`), or by the method's
  namespace when no feature is declared. The renderer never infers features from
  method names.
- **Methods by who starts them.** Each card groups its methods under _Editor
  requests_, _Editor notifies_, _Both ways_, _Server notifies_, and _Server
  requests_. Every method row shows a flow glyph, its name within the area, its
  params, and for a request `→` its result, aligned in columns down the card.
- **Payload types.** Types carried by more than one method, showing how many
  methods use each type and in which areas. Select a type to see its shape and
  highlight the methods that carry it.
- **Standard LSP.** Standard methods appear in a muted section, one line per
  namespace. Any method the server sends as a different kind than LSP defines is
  called out at the top, and handlers the server registers without advertising
  (`metadata.unadvertised`) sit in a closed disclosure.
- **Details.** Selecting a method shows what advertises it (a
  `ServerCapabilities` field, a dynamic registration, or every session), the
  client member that sends it, and its payload types two levels deep by their
  JSON field names.

The renderer reads a `graph/v0` extraction containing one `message:<method>`
entity per message and one `type:<full name>` entity per payload type. Each
message entity has kind `request` or `notification` and sets `data.method`,
`data.direction` (`toServer`, `toEditor`, or `both`), `data.standard`,
`data.params`, `data.result`, and optionally `data.feature`. Each payload type
entity has kind `type` and sets `data.fields`. See the
[package README](../../../packages/renderers/language-server/README.md#the-extraction-it-reads)
for the full list of fields.

## What a comparison shows

Added and removed methods and payload types are tinted in their change color,
with their status at the end of the row. Removed items have a dashed edge, and a
dashed edge always means removed. Modified methods show their changed params or
result as `old → new`. The payload types panel lists every changed type, even
when only one method carries it. The summary bar counts requests, notifications,
and payload types. In the Changes scope, unchanged methods fold inside their
cards, and areas without changes are omitted.

## Start from this definition

<!-- generated: definition -->

```json
{
  "id": "example",
  "extractor": "my-extractor",
  "renderer": "language-server"
}
```

<!-- end generated: definition -->

## Limitations

- Animated mode isn't available yet; comparisons use Diff or Side by side.
- When an extraction doesn't declare features, methods are grouped by namespace,
  so a server whose methods share one namespace appears as a single large card.
- Payload types display the server language's type names (such as `Hover option`
  in F#) rather than the LSP specification names. For standard messages, the
  details view includes the LSP names alongside them.
- Each view draws one server. To project multiple servers, create a separate
  definition for each.

## Related

- [`api`](api.md), for a server's library API.
- [`graph`](graph.md), for any other `graph/v0` extraction.

## How it works

See the [package README](../../../packages/renderers/language-server/README.md).

## Build your own

Before writing a custom renderer, try `graph` on the same extraction to see the
messages and payload types as a graph. To adapt this design, copy the package
and run its scenarios in the fixtures workbench
(`npx projections-renderer-workbench --fixtures scenarios.json --renderer .`).
Run `npm run build` as you edit, and the workbench reloads after every build.
See [Develop a renderer](../../guides/develop-a-renderer.md).
