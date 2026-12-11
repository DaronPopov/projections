# Renderer kit: type and values

Readers scan a projection in seconds, so its text hierarchy needs to be clear at
a glance. The kit's type roles and quiet text pieces keep that hierarchy
consistent across renderers; the authoring guide's
[visual craft](../agents/create-projection.md#visual-craft) rules cover when to
use each one.

## Type roles

A type role describes what a piece of text is and sets its size, weight, font,
and tone from the theme so cards read consistently across views. Use a role
instead of a raw size:

<!-- prettier-ignore -->
| Role | Use | Style |
|---|---|---|
| `title` | Card name | Body size, semibold |
| `heading` | Section inside a card or group header band | One step smaller, semibold |
| `kind` | Category word above a title ("Job", "Service") | Smallest step, medium, muted |
| `label` | Key beside a value ("Runs on") | Muted, matching the value's size |
| `value` | Body text | Matches surrounding text |
| `code` | Identifier, path, version, or expression | Monospace, one pixel smaller |
| `meta` | Secondary detail ("40 min") | Smallest step, muted |
| `figure` | Count or number in a column | Tabular figures |

Pass `Text variant="title"` (or any other role) in React, or add the
`pk-type-<role>` class (`typeRoleClass(role)`, from the kit's main entry) to any
element without React. Kit components apply these roles themselves: an
`EntityCard` name uses `title`, `Facts` labels use `label`, and a `Group` header
band uses `heading`. Unmuted roles inherit the surrounding text color, so
removed items stay muted.

## Wrap before truncating

Titles and values wrap before they are cut. Text that doesn't fit its line
breaks between its words onto more lines, and the box that holds it grows to
fit: a card's label, a group's title, a fact, a field, a list item. Cut text
short with an ellipsis only as a last resort, and keep the part that tells the
item apart.

- **Break between words.** Lines break after a space or one of `, . _ / - :`,
  before a capital inside a camelCase name, or before a `(`, `[` or `<` that
  opens an argument list (`wrapText` and `cardLabelLines` in SVG,
  `BreakableText` in HTML, which kit components use for their text already).
  Between tokens first: a token (`WithInfoValidatorFunction`) moves to the next
  line whole, and breaks at a separator or hump only where it alone is longer
  than a line (`betweenTokens`; `pk-token` in HTML). A hash (`isOpaqueHash`) is
  never broken; one longer than a line shows its first 12 digits.
- **Grow, then wrap.** A graph's cards first grow wider, up to the widest card
  (`cardWidthRange.max`, 216 units), and a label that still doesn't fit wraps
  there onto a balanced block, the card growing a line
  (`cardTextMetrics.labelLine`) for each. The layout places every card at its
  height, so nothing overlaps.
- **Up to a limit.** A title takes at most `titleLines` (3) lines; a card's
  subtitle takes `subtitleMetrics.lines` (3). HTML text in a fact, field or list
  item wraps as far as it needs.
- **Cut last, keeping what differs.** Only text that needs more lines, or a word
  longer than a whole line, is cut, with the whole text in a tooltip or the
  details. A name cut past its lines keeps its end (`cutKeepingEnd`:
  `Microsoft.…Abstractions`, `Refresh…missing episodes`), where names sharing a
  namespace or verb differ; a changed value starts where its two sides differ
  (`cutChange`).
- **One line by design.** A few pieces are held to one line because their band
  never changes height: change status in its footer band or status cell, a
  card's kind line, its note and the detail beside them, and a graph's footer
  caption. The one exception a renderer may take is a dense row: a compact list
  of many one-line rows may cut a name on its line rather than grow the row,
  marked with `densityCut(whole)` (its whole text in the title). Anywhere else,
  a `NameLine` name or `<Identifier truncate>` cut where its row could take
  another line breaks the rule.

The `wrap-before-cut` check reports text cut with an ellipsis where it could
have wrapped: HTML text cut on one line, with CSS or in script, and SVG text cut
on fewer than three lines, unless it is a density cut with its title
([renderer checks](../../packages/renderers/testing/README.md#check-every-scenario)).

## Subject icons

A projection is mostly text, so a little iconography lets the eye land on what
kind of thing changed before reading. Use it sparingly, and only to say what
kind of thing something is: a subject icon from the SDK's vocabulary
(`subjectIconNames`, such as `route`, `command`, `package`, `table`, `schema`,
`event`, `job`, `host` or `setting`) goes in one of two places:

- **Before a section's title**, for the subject the section holds:
  `Group icon="table"`. When every card in a view is one kind, this is the only
  icon it needs.
- **Before a card's kind word**, small and muted in the kind line's own color:
  `EntityCard kind="Job" icon="job"`. The icon always sits beside the word,
  never in its place; a card without a `kind` draws no icon, and a card has at
  most one. The graph canvas does the same with its `icon` prop.

Rows, values, chips, table cells and statuses get no subject icons. Icons are
hidden from assistive technology (the word says what they mean), and a renderer
asks for a name, never a glyph: each is the host's `icon-<name>` theme token, so
a host can draw its own icon set. Choose a subject only for a kind the renderer
knows; never guess one from an arbitrary data field. The built-in
`subject-icons` check fails an icon in a row, cell, chip, value or status, one
without its word beside it, and one exposed to assistive technology.

## Code and words

Text is sans by default, and monospace only for what a person would type or
search for: identifiers, paths, versions, expressions and commands. Labels,
prose, counts and descriptions stay sans, even beside code. The kit never
guesses from what text looks like, so each component that draws a value says
which font it takes:

<!-- prettier-ignore -->
| Component | Prop | Default |
|---|---|---|
| `ValueChange`, `ValueList`, `RelationshipItem`, `Tag`, `Chip` | `font` | `text` (`code` for `Chip`) |
| `Facts` | `labelFont`, `valueFont` | `text` |
| `Fact`, `Field` | `font`, for the value | The list's `valueFont` |
| `Fields` | `valueFont` | `code`: raw data keys and values |
| `EntityCard` | `titleFont`, `subtitleFont` | `text` |
| `Group` | `titleFont` | `text` |
| `MatrixGrid` axis | `font` | `text` |
| `DataTable` column | `font` | `text` |

`font="code"` sets a value in monospace and marks it as an identifier. For code
inside words ("Runs `npm test` on push"), keep the line sans and wrap the code
in `Code` (or `Identifier` for a name). The older `code` prop of `ValueChange`,
`ValueList`, `Tag` and a `MatrixGrid` axis still works, but `font` replaces it.

The `code-font` check reports code set in sans and prose set in monospace
([renderer checks](../../packages/renderers/testing/README.md#craft-notes)). A
font you give (`font`, or a list's `valueFont`) is declared: the check takes it
at its word, so a `Field` set to `font="text"` for a message that quotes a
version or a module path isn't flagged.

## Facts and value lists

`Facts` and `Fact` render a key-value list with muted UI-font labels ("Runs on")
in an aligned column. `meta` adds a muted note after a value ("and 8 run steps")
instead of a separate row, and `change` marks an added or removed row. `Fields`
and `Field` are the same list with `labelFont="code"` for raw data keys. While
every key fits on one line in a column half the list's width, and leaves its
values a column at least 12 characters wide, keys and values sit side by side;
once one doesn't (`InstanceModerationNote#destroy?` in a narrow card, or chips
beside `callbacks` in a card 220 px wide), the whole list stacks, each key on
its own line and its value indented under it, so neither wraps into a sliver.
The decision reads only the keys and the list's width, never a value, so a
comparison never moves a key.

`ValueList` renders a list of values as text, separated by commas (or
`separator="dot"`) and wrapping between items, or stacked one per line
(`layout="stack"`). Added items appear in the added hue after `+`, removed items
are struck through in the removed hue after `−`, and changed items show the old
value (`was`) struck through, an arrow, and the new value. The hue and
strikethrough fade with `emphasis`, which inherits from the surrounding item
when omitted. At zero emphasis, the sign stays visible in a muted color, as it
does on a chip. Marks are announced in words to assistive technology. Items are
unboxed by default; `display="chips"` renders them as chips (`ChangePills`) for
small or selectable sets. `ValueMark` marks one value the same way, and
`ValueChange variant="text"` renders a single value change without pills. An
item that arrives or leaves with an item already marked around it (the graders
of an added stimulus, in its Added card) takes `paint: false`, as a `Chip` can.
It keeps its sign, strike and words but takes no hue and marks no change of its
own, so the card keeps its fill and change colors never nest.

## Prose that changed

A passage that changed (a description, an instruction, a note) is one piece of
prose with a few words changed, not an old value and a new one. `ProseDiff`
draws it as a word diff: `<ProseDiff before={was} after={now} />`.

- **Words.** Words both revisions have are drawn as they are. Words only Before
  has are struck through in the removed hue, and words only After has are in the
  added hue. Each stretch of changes is gathered into one removed run and one
  added run, so `the old way` → `a new path` reads as one change.
- **Inline code.** Backtick spans are code on each side, as `Prose` sets them,
  even where a change splits a span.
- **Spacing.** An added run is spaced from the removed run it replaces, and a
  removed run's trailing space falls outside its strike.
- **Rewrites.** When the diff keeps less than about half of the shorter wording,
  the old passage is struck through whole, followed by the new one, because
  interleaved fragments are unreadable. A passage that only grew or shrank keeps
  its old wording whole and reads as runs.
- **Panes and nesting.** A held pane draws its own revision, marking only its
  side's changed words. No run is signed or boxed, so whatever holds the passage
  stays neutral.

`proseDiff(before, after)` (the framework-free entry) returns the runs (each
with a stable `key`, its `op`, its balanced `text` and whether it is `spaced`)
or a rewrite, for drawing in SVG or elsewhere.

A list of prose items (the cases a rule covers, a checklist) is
`ValueList layout="lines"`. Each item is a passage that wraps across the list's
whole width, with its backtick spans set as code. An added or removed line is
marked like any `ValueList` item. A reworded line (`change: 'modified'`, with
its old wording in `was` and both as text) is a `ProseDiff` of the two after a
`~` sign, and only the sign takes the modified hue. `listDiff(before, after)`
builds those items from two lists of strings, in order:

```tsx
const items = listDiff(clause.before.covers, clause.after.covers).map(item => ({
  key: item.key,
  label: item.text,
  ...(item.op === 'same' ? {} : {change: item.op}),
  ...(item.was === undefined ? {} : {was: item.was}),
}))
// A held pane lists its own revision's items: no added one in Before, no removed one in After.
const shown = pane ? items.filter(item => item.change !== (pane === 'before' ? 'added' : 'removed')) : items
return <ValueList label="Covers" layout="lines" items={shown} />
```

`listDiff` aligns the lists item by item. In each stretch of changes, it pairs a
removed item with the added item that rewords it (one whose words mostly
survive, measured against the shorter of the two) as one `modified` item, so a
two-word edit isn't a struck paragraph followed by a new one. A removed item
nothing rewords comes before the added items of its stretch. Keys are stable for
the same lists.

## Details of a selection

The host's detail card and docked details show an item's raw `data` unless the
renderer describes it. Give `details(row, context)` in the mount options (or the
view's `options`) to describe the selected row in your own words: return
sections of passages, lines and fields (`DetailsSection`), or nothing for the
host's own. Build them from both sides of the row with `sidesOf(row, pick)` and
`detailLines` (a list of prose lines, with added, removed and reworded lines
paired as `listDiff` pairs them), `detailPassage` (a passage, reworded as a word
diff) and `detailField` (a named value, old → new). An item added or removed
whole lists its details unmarked: the item already says its change. The shell
sends them for the selection whenever the selection, the document or the
controls change (a part's selection is described by its row), so keep clause
text, prompts and settings out of the overview and in the details. See the
[frame protocol](../contracts/renderer-frames.md) for the `details` message.

## Quiet text pieces

`Code` renders inline code in prose or a value (an expression, path, or version)
in monospace, inheriting the surrounding text color with no fill or border.
`Slot` renders a named placeholder in a template (`Build on os`) as muted
monospace without brackets. `Tag` renders a quiet category label (such as a
lifetime or mode) with a recessed fill and no border.

## Grids over two axes

`MatrixGrid` renders a two-axis table (such as matrix runs by OS and compiler,
or flags by environment). The corner names both axes (`os × compiler`), the
edges list row and column values once, and each cell shows only what its
headings don't already say. `cell(row, column)` returns a cell, or `null` for an
empty hatched cell. A cell without `content` shows a small mark, using its full
name (`title`) as a tooltip and for screen readers (or `present`, "Present" by
default, when it has no title). Added or removed values and cells render as
change regions. Pass a `caption` to place several grids side by side, one per
extra dimension. With one axis (no `columns`), cells run down the side by
default. Pass `across` to place them in one row under their values instead,
keeping a few short values (such as versions) to two rows.
