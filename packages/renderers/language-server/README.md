---
description: Built-in renderer for a language server's protocol
---

# Language server renderer

`@githubnext/projections-renderer-language-server` presents the messages
exchanged between an editor and a language server, or a comparison of two
revisions of them. It handles the definition renderer name `language-server` and
is built with the [renderer kit](../kit/README.md).

## What it shows

- **Two lanes.** The editor rail sits on the left and the server rail on the
  right, each topped with a label naming it (the server's name and version come
  from the extraction's `metadata.server`).
- **Messages as wires between the rails.** Each wire starts from a dot on the
  sender's rail with the method name beside it, and ends on the receiver's rail
  with an arrowhead preceded by the payload type. A request's reply runs back
  underneath as a dotted line to an open arrowhead, with the result type at its
  starting end so both types stack on the answering side. A notification is a
  single wire pointing in its direction of travel; `$/progress`, which travels
  both ways, has an arrowhead at each end.
- **Bands by namespace.** Messages are grouped into namespace bands (`fsharp/`,
  `test/`, `textDocument/`) in flow order: requests to the server, notifications
  to the server, bidirectional messages, and then messages from the server. The
  server's own protocol comes first on a tinted surface in the accent color;
  standard LSP follows in quieter styling, drawing each request as a compact
  wire with its dotted return underneath.
- **Specification mismatches.** A message whose kind differs from the LSP
  specification (such as a server sending a notification where LSP defines a
  request) carries a warning glyph and notes the mismatch when selected.
- **Message details.** Selecting a message opens its details inline: how it is
  advertised (`ServerCapabilities.hoverProvider`, a dynamic registration, or in
  every session), the client member that sends it, and its payload types
  expanded two levels deep, with each field shown by its JSON name.
- **Payload types.** Types appear as chips below the lanes; selecting one opens
  its shape and the methods that carry it.
- **Unadvertised handlers and extraction metadata.** Standard handlers the
  server registers without advertising (`metadata.unadvertised`) appear in a
  collapsed disclosure, along with how the extraction was read
  (`metadata.client`).

## Comparisons

The renderer supports diff and side-by-side comparisons. Each changed message is
tinted with its change's region fill and drawn in the matching hue according to
the host's emphasis, with its status shown after its name. Removed messages use
**dashed** wires, and dashed styling is reserved for removals. When the host
highlights an added message, its wires draw in from the sender's rail unless
reduced motion is enabled. A changed payload type appears as `old → new` on its
wire. In the Changes scope, runs of unchanged messages fold within their band,
and bands without changes are omitted.

## The extraction it reads

The renderer reads `graph/v0` extractions using these conventions:

<!-- prettier-ignore -->
| Entity | `kind` | `data` |
|---|---|---|
| `message:<method>` | `request` or `notification` | `method`, `direction` (`toServer`, `toEditor` or `both`), `standard` (whether LSP defines it), `params`, `result`, and optionally `capability`, `registration` (`static`, `dynamic` or `always`), `member`, `carries`, `specKind`, `specParams`, `specResult` |
| `type:<full name>` | `type` | `name`, `form` (`record`, `union`, `enum`, `class`), `fields` (`{name, type, optional}`), `cases`, `values` |

Relationships from a message to the types it carries (`params`, `result`,
`carries`) are not drawn; a message's details expand those types instead.

## Scenarios

[`scenarios.json`](scenarios.json) contains two real extractions, each read from
a running FsAutoComplete server: today's (0.87.0), and 0.78.5 from before its
test explorer, which the second scenario compares with it.
