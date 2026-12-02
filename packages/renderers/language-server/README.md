---
description: Built-in renderer for a language server's protocol
---

# Language server renderer

`@githubnext/projections-renderer-language-server` presents the messages
exchanged between an editor and a language server, or a comparison of two
revisions of them. It handles the definition renderer name `language-server` and
is built with the [renderer kit](../kit/README.md).

## What it shows

- **A card per feature area.** The server's own methods are grouped by the
  feature declared in the extraction (`data.feature`), or by their namespace
  (`fsharp/`, `fsproj/`, `test/`) when no feature is declared. The renderer
  never guesses grouping from method names, and cards appear largest area first.
- **Methods by who starts them.** Within a card, methods are grouped under
  _Editor requests_, _Editor notifies_, _Both ways_, _Server notifies_, and
  _Server requests_. Each row shows a small flow glyph (an arrow toward the
  receiver, with a lighter return arrow beneath it when the sender waits for an
  answer), the method name without the card's namespace, and what it carries:
  its params and, for a request, `→` followed by its result. Because each card
  is a single grid, names, params, and results line up down the card.
- **Payload types** carried by more than one method (the vocabulary the editor
  and server share), showing how many methods use each type and in which areas.
  Selecting a type opens its shape and highlights the methods that carry it.
- **Standard LSP**, shown in a muted panel with one line per namespace and a
  flow glyph on each method. If the server sends a method as a different kind
  than LSP defines (such as a notification where the specification has a
  request), it is called out at the top of the panel and flagged where it is
  listed. Standard handlers the server registers without advertising
  (`metadata.unadvertised`) sit in a closed disclosure, followed by the server's
  name and how the extraction was read (`metadata.server`, `metadata.client`).
- **Selecting a method** opens its details in its row: what advertises it (a
  `ServerCapabilities` field, a dynamic registration, or every session), the
  client member that sends it, and its payload types two levels deep by their
  JSON field names.

Only method names, types, and field names use monospace; headings, counts, and
explanations use the UI font.

## Comparisons

Comparisons support Diff and Side by side. An added or removed method, standard
method, or payload type appears as a tinted region in its change color, with its
status at the end of the row. Removed items have a **dashed** edge, and dashed
means removed and nothing else. A modified method marks only what changed,
showing its old and new params or result as `old → new` in their hues. The
payload types panel also lists every type that changed, so a change to a type
carried by a single method still appears. In the Changes scope, unchanged
methods fold inside their cards, and areas and namespaces without changes are
omitted.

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
