# Language server

This renderer shows the protocol between an editor and a language server: the
editor sits on one side, the server sits on the other, and each message is drawn
as an arrow pointing in the direction it travels. Requests cross from one side
to the other with their replies returning underneath, while notifications appear
as single arrows. The server's own protocol is shown first, followed in a more
muted style by the standard LSP methods it advertises. Across a pull request, it
answers "what can an editor now ask this server, and what will the server now
tell the editor?"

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

- **Two lanes.** The editor's rail sits on the left and the server's rail sits
  on the right, each topped with a labeled post. The server's post displays
  `metadata.server`.
- **A wire per message.** Each wire starts from a dot on the sender's rail, with
  the method name next to it, and runs to an arrowhead on the receiver's rail
  with the payload type placed just before the head. For a request, a dotted
  reply wire runs back underneath to an open arrowhead labeled with the result
  type. Because `$/progress` travels in both directions, it has an arrowhead at
  each end.
- **Bands by namespace.** Messages are arranged in flow order: requests to the
  server, notifications to the server, bidirectional messages, and messages sent
  by the server. The server's own protocol appears first in the accent color on
  a tinted background. Standard LSP methods follow in a muted style, with each
  request drawn as a compact wire and its return underneath.
- **A warning glyph.** Marks any message the server sends as a different kind
  than LSP defines, such as a notification where the specification defines a
  request.
- **Details.** Selecting a message shows how it is advertised (a
  `ServerCapabilities` field, dynamic registration, or every session), the
  client member that sends it, and its payload types two levels deep using their
  JSON field names.
- **Payload types.** Shown as chips below the lanes. Select a chip to inspect
  its shape and see which methods carry it.
- **Unadvertised handlers.** Standard handlers that the server registers without
  advertising (`metadata.unadvertised`) are kept in a collapsed disclosure.

The renderer reads a `graph/v0` extraction with one `message:<method>` entity
per message and one `type:<full name>` entity per payload type. Each message
entity has kind `request` or `notification` and sets `data.method`,
`data.direction` (`toServer`, `toEditor`, or `both`), `data.standard`,
`data.params`, and `data.result`. Each payload type entity has kind `type` and
sets `data.fields`. The
[package README](../../../packages/renderers/language-server/README.md#the-extraction-it-reads)
lists every field.

## What a comparison shows

Added messages draw in from the sender's rail on a green tint. Removed messages
appear on a red tint with dashed wires, and dashed styling always indicates a
removal. Modified messages are drawn in amber, with any changed payload type
shown as `old → new` on its wire.

The summary bar counts requests, notifications, and payload types. In the
Changes scope, unchanged messages fold within their band, and bands without
changes are omitted.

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
- Payload types use the server language's own type names (such as `Hover option`
  in F#) rather than the LSP specification's names. For standard messages, the
  details view shows the LSP names alongside them.
- Each view draws a single server. To project multiple servers, create a
  separate definition for each one.

## Related

- [`api`](api.md), for a server's library API.
- [`graph`](graph.md), for any other `graph/v0` extraction.

## How it works

See the [package README](../../../packages/renderers/language-server/README.md).

## Build your own

Before writing a custom renderer, try `graph` on the same extraction to see the
messages and payload types as a graph without lanes. To adapt this design, copy
the package and run its scenarios in the fixtures workbench
(`npx projections-renderer-workbench --fixtures scenarios.json --renderer .`).
Run `npm run build` as you edit, and the workbench reloads after every build.
See [Develop a renderer](../../guides/develop-a-renderer.md).
