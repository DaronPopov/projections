---
description: "Built-in DI renderer: registrations and their lifetime marks"
---

# Dependency-injection renderer

`@githubnext/projections-renderer-dependency-injection` presents an
`architecture/v0` container composition, or a comparison of two, as one card per
registration. It handles the definition renderer name `dependency-injection` and
is built with the [renderer kit](../kit/README.md).

## What it shows

A container registration is three entities — the requested **service**, the
**registration** that binds it and the **implementation** that satisfies it —
but one decision, so they fold into one card:

- A card is a kit graph card (the kit's card metrics and text styles): its kind
  line names the contract (or says `Self-registered` when the implementation is
  registered as its own type) with the **lifetime** at its right, and the
  implementation sits under it; the stacking says one implements the other. The
  lifetime is a pill inset in the card's top right (the kit's `pillMetrics`,
  sized to the label as drawn and aligned optically), and the registration's
  hover, focus and selection tint the pill, in its shape.
- The **lifetime mark** beside those two lines draws the lifetime: solid for a
  singleton, dashed for scoped, dotted for transient, faint dots for an
  implementation no registration resolves. The host's legend shows each mark
  with what it means (`Singleton: one per app`).
- A service registered more than once (`listsRegistrations`) lists its
  registrations in order, one row each: its lifetime mark, its implementation
  and its lifetime pill, at the name's right when it fits there (as a
  one-registration card's is), so a row with nothing more to say takes one line,
  else under the name. The last, which a single injection resolves, says
  `For single injection`; a collection injection gets every row, and the
  consumers the extraction records injecting them as a collection
  (`DiUnit.collectedBy`, from `dependsOn` links with `collection`) are named
  under the heading (`collectionNote`). The rules between rows are inset to the
  text and in the quieter `--border`, so the rows read as one group under the
  service. Its name selects the implementation, its pill the registration. Keyed
  services show their key.
- The lifetime label is the container's own scope name when it says more than
  the lifetime (`Prototype`, `Request`, `Session`), from the registration's
  `data.scope`. A registration whose container changed its lifetime
  (`data.declaredLifetime`, NestJS's implicit request scoping) says so in its
  accessible label.
- An alias registration (a `registration → service` relationship, NestJS's
  `useExisting`) names the service it forwards to and is drawn as a dotted alias
  arrow, called out in the legend.
- A card shows its container name (`data.name`, a Spring bean name) when it is
  not the one derived from its type, or when another card would otherwise read
  the same, and otherwise its module (`data.module`).
- Constructor dependencies (`implementation → service` relationships) are arrows
  from the card that injects to the card it receives. A collection dependency is
  dashed, an optional one faint, and a `resolves` relationship (resolved at run
  time from a scope) is dashed and called out in the legend, which the host
  draws once beside every pane (`diLegend`).

Composition is derived from endpoint kinds (`service`, `registration`,
`implementation`), not relationship kinds. The last registration of a service
(by `data.ordinal`) is the one a single injection resolves: the headline of a
one-registration card, and the resolved row of a card that lists them. Every
card part, and every arrow, is a keyboard-focusable button that selects its
entity or relationship row.

## Timeline

The comparison decides the order; this renderer follows its steps on the kit's
schedule (`scheduleSteps`, with the kit's holds between steps) and reports their
ends to the host. A card arrives in the earliest step that changes one of its
parts (service, registration or implementation), leaves in the latest, and an
existing card's lifetime mark morphs between its patterns, and its text
crossfades, in the latest step that changes it. A dependency arrow is a
relationship row: it fades in, out, or across to its new endpoints in its own
step. A custom comparator's order (for example the `priority-order` example)
therefore changes what happens first, and an explicit reverse order is followed
when playing backward.

Both revisions share one layered layout, so no card moves while scrubbing, and
the view box covers both endpoints, so the composition never zooms. It opens
fitted to the frame and never magnified, unless that draws its text below the
kit's 8 px opening floor: then it opens at the floor, at the top centre (its
root), and scrolls; the host draws the kit's `zoomControls` (Zoom out stops at
the fit, Fit to view returns to it, Zoom in enlarges it), and Ctrl/⌘-wheel or
pinch zooms too. Arrows never outlive or precede their cards. Change emphasis
uses the host's `highlighting` only, so both endpoints are neutral. Identity
comes only from the comparison.

At most `diUnitLimit` (400) cards are drawn, of both revisions together, and
only those are laid out, routed and measured (`diCap`, before the layout): every
changed card first (its parts changed, it gained or lost a dependency, or it is
an end of a dependency that changed, such as one that became optional), then the
cards a change links to, then the most connected of the rest, by ID. So the
limit leaves out only unchanged cards unless the changes alone are more, and a
container of thousands of registrations costs what 400 cards cost. A notice says
how many of how many are drawn.

Above `diFoldThreshold` (150) units, a composition is grouped by module
(`foldModules`, deck decision 2026-12-08-large-di-legibility): a unit's module
is its registration's or service's `module` (NestJS), else the assembly or
package of its implementation's type ID (`moduleOfType`: dotnet-di's
`Assembly:Namespace.Type`, spring-di's `com.example.Type`). Each module is drawn
open, in a frame (`layoutDiGroups`, `ModuleFrames`), with its units near the
changes (the Changes scope's rule: each changed unit and the units it links to)
and one card folding the rest; a module with none near a change folds into one
card in its own frame (`FoldCard`, one line like the kit's compact card). A fold
the person opens is drawn whole (`useOpenModules`). The modules are blocks in
tiers (`blockTiers`), so every arrow between them points down, and arrows keep
out of the frames of modules they don't join (`routeLinks`' enclosures). Links
between two folds aren't drawn, nor is an unchanged link that would point up
into a fold, which stands for units on both sides of a cycle (`foldLinksDown`).
A grouping that would still draw more than `diGroupLimit` (150) cards is drawn
as before, capped: its arrows between modules would cost far more to route than
the layered composition's.

## Diff mode

Besides side by side, animated and swipe, the renderer declares the host's
`diff` comparison mode: both revisions at once, in the same union layout the
transition uses. The host's summary bar, along the bottom of every view, counts
the composition
(`10 services +2 −1 · 11 registrations +2 −1 ~1 · 11 implementations +2 −1 · 10 dependencies +3 −2 · 1 runtime resolution +1`),
then what changed about units in both revisions, by the field it is read from
(`1 lifetime changed`; `implementation`, the service's `type`) and units
renamed, each filtering to its cards. A registration is counted once, as an
entity: the relationships that fold a service's parts into its card
(`registration`, `implements`, `provides`, `imports`) are structure. The view
draws no summary line.

Every changed card takes the kit graph card's change marks (the kit's
`CardChangeMarks`, as the dependency graph's cards do): filled with its change's
hue under a strong edge of it, and its status in a band across its bottom. The
fill is drawn in slices, one per part (the lifetime, the contract and the
implementation), so a part that changed tints its own slice with its own change
(the lifetime's pill stays neutral over it).

- An added card is green, a removed one red, dashed and struck through.
- A modified card shows each change in place, so it stays neutral (no fill, a
  neutral border and band; change colours never nest) and its status words carry
  the change's hue: its old value struck through then the new one: a lifetime at
  the kind line's right (`Scoped → Singleton`), an implementation as the old
  name above the new. Other changes (the service type) are listed under the
  name. Its band says what changed (`Lifetime changed`).
- A card that lists registrations matches them across revisions by the
  comparison's identity, merged in order (`matchRegistrations`: the longest
  common subsequence). Extractors identify a registration by what it binds, not
  its place (`dotnet-di` since identity version 2), so one inserted in the
  middle is the only one added, and the card, the comparison, its table and its
  text agree. Each row takes its own change: an added or removed registration's
  pill takes its change's fill, a removed implementation's name is struck, a
  changed lifetime shows old → new in its pill, and each changed row states its
  change in the kit's status line at its right (`Added`, `Lifetime changed`,
  `Implementation changed` when a comparator pairs it with another binding). The
  row itself is never filled, so change colours never nest. The card holds those
  changes, so it stays neutral, and its band says what changed in them
  (`Registration added`). A registration appended to `IConfigureOptions<T>`
  therefore reads as one added row, not a swap, a lifetime change and a count
  change. A service type, key or note, or a matched implementation's name, that
  differs between the revisions shows Before's struck through above After's, and
  a row whose registration is unchanged states its implementation's own change
  (`Renamed`). Each row is announced by its place in its own revision. The
  transition packs the rows of both revisions in their merged order, each taking
  a share of its room at each moment, with the kit's step windows
  (`stepWindows`): a departing row fades out, then its room closes; an arriving
  row's room opens, then it fades in; a row out of order (a reorder) fades out
  at its place in Before, the two places' rooms swap while it is hidden, and it
  fades in at its place in After, all over its link's step (`reorderShares`), so
  it never passes through the rows between. So a visible row never overlaps
  another whatever order a comparator gives the steps, each endpoint packs its
  own revision's rows, and an inserted registration's room opens in the step
  that shifts the rows after it (their links' `ordinal`), so it makes room
  before it arrives. The card is as tall as the packing ever reaches, so it
  never resizes; a row not yet arrived is hidden from focus and hit testing,
  each revision's text shows in its half of the step, a removal is struck only
  while it is emphasized, and the resolved note moves to the new last row with
  the row it moves to (its arrival, or its link's step). The rule above a row
  fades as the rows above it close, so the top row has none. The card's form is
  shared by both revisions, so it is marked `unionFormMark`, which
  `neutral-endpoints` lists as exempt with its reason.
- A card in both revisions that gained or lost links stays neutral, its status
  in the modified hue, lists them under its name by the cards they point at
  (`− IPricing + IPriceCalculator`) and says so in its band
  (`Dependencies changed`, `Runtime resolution added`); the links are drawn
  green, or red and dashed, and a rewired link shows both.
- Text is never cut short: long contracts, implementations, keys, notes, link
  names and old and new values wrap onto more lines (breaking long identifiers
  after `_ . / - , :` first), and a lifetime or key stays beside its name when
  it fits, or takes a line of its own. Wrapped text and change lines make a card
  taller and move the layers below it down, so nothing overlaps.

The diff opens fitted, the whole composition in view, as the transition and a
single revision do, or at the 8 px opening floor on its top row's leftmost card;
Zoom in enlarges it.

Every change is in each part's accessible label too ("lifetime changed, was
Scoped, now Singleton"). Colors follow the host's highlighting, so turning it
off draws the marks plain; struck text and dashed removed links remain.

## Development

```sh
npm run build -w @githubnext/projections-renderer-dependency-injection
npm test -w @githubnext/projections-renderer-dependency-injection
# Dense scrubbing in the real host frame (Chromium and WebKit, desktop and mobile)
npm run test:browser -w @githubnext/projections-renderer-harness -- dependency-injection/
```

`test/large.mjs` generates a NestJS-shaped container pair of about 4,500
entities and 200 changes (`largePair`), which `test/large.test.mjs` checks the
cap against. `test/fixtures/` holds synthetic before/after pairs of plain
protocol-v0 extractions (`orders`, `scoring`) and real `nestjs-di` and
`spring-di` output for their sample applications (`nestjs-orders`,
`spring-orders`; see `test/fixtures.mjs`). The model all of them follow is
[one model for dependency injection](../../../docs/models/dependency-injection-model.md),
and `test/invariants.mjs` exports frame checks (`checkTransitionFrame`,
`measureRenderedFrame`, `checkRenderedFrame`) shared with browser scrubbing
tests.
