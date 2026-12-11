# Proposal: one host UI, skins implement primitives

Status: **proposal**. Nothing here is implemented yet. It responds to finding 1
of the December code quality review: the host UIs re-implement one product, and
they drift. It leaves the headless core, the renderer protocol and the
`InspectorHost` interface unchanged, and builds on the
[structural verification proposal](verification-proposal.md) to keep the result
from drifting again.

## Problem and history

Projections is presented by three host UIs today:

- the **default UI**, `@githubnext/projections-host/ui` in
  `packages/host/core/src/ui/`, built with shadcn/ui on Radix and
  `lucide-react`;
- the **VS Code UI**, `@githubnext/projections-host-vscode` in
  `packages/host/vscode-ui/`, built with VSCode Elements and codicons;
- a **design-system skin in another host**, built on that host's own component
  library and kept outside this repository.

All three draw the same product (a toolbar, a summary bar, a detail card,
settings and overflow menus, the table and text views, playback and the pair
picker) on the same headless core. The review measured 42–71% line similarity
between counterpart files across the UIs. The files pair up by name:
`toolbar.tsx`, `summary-bar.tsx`, `settings-menu.tsx`, `pickers.tsx`,
`playback.tsx`, `scope-switch.tsx`, `view-controls.tsx`, `detail-card.tsx`,
`explorer.tsx`, `view.tsx` and others exist in both `packages/host/core/src/ui/`
and `packages/host/vscode-ui/src/`.

The UIs drift. For example, read-only views exist only in the default UI:
`ProjectionViewProps.selectable` (`false` for an embed or a picture where
nothing can be selected) has no counterpart in `VscodeProjectionViewProps`,
although the VS Code UI documents itself as a drop-in with "the same props".

The project's log shows how this arose:

- **Nov 3.** A headless core, plus a design-system host UI package that builds
  its own `ProjectionView` and `ComparisonExplorer` on it.
- **Nov 7.** A third host UI "beside the default and … UIs … with the same props
  and block names", for VS Code, on VSCode Elements.
- **Nov 9.** The open-source release ships its own default UI.

Logic is shared: `useProjection`, `ProjectionStage`, `useComparisonPair`,
`useFitPlan`, `useDetailCard` and the rest of the core serve every UI. Views,
however, are written once per component library, and parity between them is kept
only by convention: matching block names, matching props, and reviewers who
remember to port a change.

## Architecture

The views are written once, against a small contract of primitive controls. Each
skin implements only that contract and a map of theme tokens.

```mermaid
flowchart TB
  subgraph host["A host: the Inspector, the VS Code extension, an embedder"]
    caps["InspectorHost capabilities<br/>openFile, copyText, openExternal, theme"]
  end
  views["@githubnext/projections-host-views<br/>ProjectionView, ComparisonExplorer, Toolbar,<br/>SummaryBar, DetailCard, menus, table and text views"]
  core["@githubnext/projections-host (headless core)<br/>useProjection, ProjectionStage, RendererFrame,<br/>useComparisonPair, useFitPlan, settings, targets"]
  contract["@githubnext/projections-host-primitives<br/>primitive contract, theme-token schema,<br/>conformance suite"]
  default["Default skin<br/>shadcn/ui, Radix, lucide-react"]
  vscode["VS Code skin<br/>VSCode Elements, codicons"]
  private["Private hosts' skins<br/>(in their own repositories)"]

  host -->|"chooses a skin, renders"| views
  views --> core
  views -->|"renders through"| contract
  default -->|implements| contract
  vscode -->|implements| contract
  private -->|implements| contract
  host --> caps
  views -.->|"calls through the existing interface"| caps
```

### The headless core is unchanged

`@githubnext/projections-host` keeps everything that must be correct and secure:
renderer frames and their protocol, progress, selection, pane sync, comparison
modes, settings, targets and annotations, and the toolbar's fit planning
(`useFitPlan`). The [headless store proposal](headless-store.md) can proceed
independently; this proposal changes what sits above the core, not the core.

### Views are written once

A new package, `@githubnext/projections-host-views`, holds every view and block
the UIs duplicate today: `ProjectionView`, `ComparisonExplorer`, `Toolbar`,
`PairPicker`, `ModeSwitch`, `Playback`, `ZoomControls`, `SummaryBar`,
`SettingsMenu`, `MoreMenu`, `ProjectionPicker`, `ViewSwitch`, the detail card,
`RawDetails`, the read-only views, the table and text views, the legend, the
notices and the loading states. Views own layout, behavior, copy and
accessibility semantics. They render controls only through the primitive
contract, and style themselves only through theme tokens.

A feature is therefore added once and reaches every skin. A prop such as
`selectable` cannot exist in one UI and not another, because there is only one
`ProjectionView`.

### The primitive contract

`@githubnext/projections-host-primitives` defines about fifteen controls as
TypeScript interfaces, together with the theme-token schema and the conformance
suite. The contract is semantic and controlled: it says what a control is and
what state it holds, never how it looks.

<!-- prettier-ignore -->
| Primitive | Purpose | Default skin today | VS Code skin today |
|---|---|---|---|
| `Button` | A labelled action | `Button` | `VscButton` |
| `IconButton` | An icon-only action with a required accessible name | `Button` (icon size), `ToolbarButton` | `VscToolbarButton`, `ActionButton` |
| `Menu` | Actions, checkable and radio items, groups, separators and submenus | `DropdownMenu` and its `Sub` parts | `overlay/menu.tsx`, `MenuEntry`, `MenuBack`, `MenuGroups` |
| `Toggle` / `SegmentedControl` | One pressed state, or one of a few options | `Toggle`, `ToggleGroup`, `SegmentedControl` | `VscRadioGroup`, `Radio`, toolbar buttons with `checked` |
| `Select` | One of many options | `Select`, `NativeSelect` | `VscSingleSelect`, `VscOption`, `overlay/quick-pick.tsx` |
| `Tooltip` | A hint on hover and focus | `Tooltip` | the `title` attribute |
| `Dialog` | A surface with the `dialog` role: About, quick picks | `Popover`, `ToolbarPopover` | `ToolbarPopover`, `overlay/quick-pick.tsx` on `Overlay` |
| `Panel` | A non-modal surface: the detail card, a docked section | `Card` | hover widget, `VscCollapsible` |
| `Badge` | A count or status, toned by change hue | `Badge` | `VscBadge` |
| `Icon` | An icon named by token, never by library | `lucide-react` | `codiconTokens`, `vscodeControlIcons` |
| `Label` | A label bound to a control | `Label` | native `label` |
| `Spinner` | Indeterminate progress | `LoaderCircle` in `updating-chip.tsx` | `VscProgressRing`, the `sync` codicon |
| `Slider` | A continuous value: playback position, renderer controls | `Slider`, `Range` | `RangeInput`, a native range input |

Some properties of the contract:

- **Menus are data.** A view passes `Menu` a tree of items (action, checkbox,
  radio group, separator, submenu), as the VS Code UI's `MenuItem` already does.
  The skin decides how a submenu is drawn: beside its menu, or covering it with
  a back row where there is no room, as the VS Code UI's `MenuBack` does.
  Keyboard and role semantics are fixed by the contract and checked by the
  conformance suite, whatever the presentation.
- **Icons are tokens.** Views name icons from a closed vocabulary that extends
  the core's existing `IconTokenName` and `ControlIcon`. A skin maps each token
  to its library's glyph, as `codiconTokens` and `vscodeControlIcons` do today.
- **No escape hatch in the contract.** There is no `className`, `style` or
  `render` prop through which a view could reach a library. A view that needs
  something new extends the contract, and every skin implements it.

The inventory in the first migration step settles the final list. Controls both
UIs use today that are candidates for it are a checkbox (`Checkbox`,
`VscCheckbox`), a text field (`Input`, `VscTextfield`), tabs (`Tabs`,
`VscTabs`), a table (`Table`, `VscTable`), a tree (`VscTree`) and a divider
(`Separator`, `VscDivider`).

### Skins implement only primitives and tokens

A skin is a package that exports one value: an implementation of every
primitive, plus a theme-token map. The token map covers:

- **colour:** surfaces, foregrounds, borders, focus, and the change hues the
  renderers already receive (`hostTheme`, `RendererTheme`);
- **type:** families, sizes and weights for body, captions and monospace;
- **spacing:** the spacing scale and control padding;
- **density:** control heights and toolbar row height, so the VS Code skin can
  be as compact as VS Code's own chrome.

The default skin's map comes from today's `projectorPalette` and `theme.css`;
the VS Code skin's from `vscodeThemeTokens(variables, kind)` over VS Code's
`--vscode-*` variables. The VS Code skin's theme fixtures in
`packages/host/vscode-ui/fixtures/themes/` move with it.

A host chooses a skin when it renders the views, for example
`<ProjectionView skin={vscodeSkin} … />`. The two public skins live in this
repository, under `packages/host/skins/default/` and
`packages/host/skins/vscode/`. Private hosts' skins live in those hosts'
repositories and depend on the published contract.

### Host capabilities stay behind the existing interface

Opening files, revealing a revision in source control, copying text, opening
external links and reporting the theme stay behind `InspectorHost`, whose
members are all optional and fall back to browser behavior (see
[Host capabilities](../desktop-surfaces.md#host-capabilities)). Views call those
capabilities; skins never do. A skin is presentation only, so a host's
integration and its look remain independent choices.

## Preventing drift

Writing the views once removes most of the duplication. The following measures
keep it from returning.

### (a) Structural: skins depend only on the contract

A skin may depend on `@githubnext/projections-host-primitives` and on its own
component library, and on no other first-party package. In particular, a skin
may not depend on the headless core or on the views, so it cannot grow a feature
of its own.

This is a structural verification rule over one `workspace-dependencies`
extraction of this repository, in the form the
[verification proposal](verification-proposal.md#rule-format) describes, in a
`.github/projections/workspace-dependencies/rules.yaml` beside a
`workspace-dependencies` projection definition:

```yaml
format: projections.rules
version: 0
selectors:
  entities:
    workspaces:
      description: Every workspace but the repository root.
      kind: package
      not: {path: '.'}
    skins:
      description: Host UI skins.
      in: workspaces
      name: '@githubnext/projections-skin-*'
  relationships:
    production:
      description: Dependencies a workspace needs at run time.
      kind: [dependencies, peerDependencies, optionalDependencies]
rules:
  - id: skins-depend-only-on-primitives
    description: >-
      A host UI skin implements the primitive contract and theme tokens, and
      depends on no other first-party package.
    enforcement: required
    only:
      scope:
        from: skins
        to: workspaces
        via: production
      allow:
        - to: {name: '@githubnext/projections-host-primitives'}
```

The rule judges a single extraction: it holds or fails for one revision,
whatever that revision is compared with. Its `scope` judges only a skin's
production dependencies on first-party workspaces, so a skin's dependency on its
own component library is outside it, and each violation names the skin as `from`
and the forbidden workspace as `to`. It is the first rule we intend to enforce
on Projections itself.

Structural verification now enforces it on this repository, in
`.github/projections/workspace-dependencies/rules.yaml`, whose layer table the
boundary script now reads too. `npm run check:boundaries` still checks imports
against declarations, which the rule above cannot see.

That stopgap covers only this repository's workspaces. A repository that embeds
this workspace cannot yet apply the constraint to its private skins:
`PROJECTIONS_BOUNDARY_RULES` accepts only code patterns, references and package
scopes forbidden everywhere, and the layer table is not configurable through it.
Until the structural rule ships, such a repository would need either a new
`layers` entry in that module's export, whose rows the script merges ahead of
its own table, or a check of its own over its skins' manifests.

### (b) A shared conformance suite

`@githubnext/projections-host-primitives` ships a conformance suite that every
skin runs, as `@githubnext/projections-renderer-testing` does for renderers. It
renders each primitive through the skin under test in a browser and checks:

- **keyboard:** activation with Enter and Space, arrow keys within menus,
  segmented controls, selects and sliders, and Escape closing overlays;
- **roles:** the ARIA role, accessible name and state (`aria-pressed`,
  `aria-checked`, `aria-expanded`, `aria-valuenow`) each primitive declares;
- **focus:** a visible focus indicator, focus moving into an opened menu or
  dialog and returning to its trigger on close;
- **disabled state:** disabled controls neither act nor take focus, where the
  contract says so;
- **menus and submenus:** opening, navigating and closing a submenu by keyboard
  and pointer, and radio and checkbox items reporting their state.

A private host runs the same suite in its own repository against its own skin.

### (c) Every view story in every skin

Storybook (`tools/storybook/`) renders every view story once per public skin,
and the screenshot script (`tools/storybook/scripts/screenshots.mjs`) captures
each story per skin. A view change that renders well in one skin and badly in
another is visible in review, and a primitive that a skin implements poorly
shows up across every story that uses it.

### (d) Declared, reviewed exceptions only

Where a skin genuinely cannot meet part of the contract, for example a submenu
depth a host's menus do not support, the exception is declared in a file beside
the skin, with the primitive, the reason and the conformance cases it skips, as
`.considered.yaml` records variances. Exceptions change only through review.
Undeclared differences are failures.

### (e) An AGENTS.md rule

AGENTS.md gains one rule, so that agents and contributors apply the architecture
by default:

> Features go in views (`packages/host/views/`). Skins hold only primitives and
> theme tokens. If a view needs a control the contract lacks, extend the
> contract and implement it in every skin.

## Migration

1. **Derive the contract from use.** Inventory the controls the default and VS
   Code UIs use today (`packages/host/core/src/ui/components/` and
   `packages/host/vscode-ui/src/elements.tsx` with `overlay/`), and the controls
   private hosts' skins use. Write the contract to cover that set, and no more.
   Add `packages/host/primitives` with the conformance suite.
2. **Port the default UI's views onto the contract.** The default UI is the most
   complete, read-only views included, so its views become
   `packages/host/views`, rewritten to render through primitives and tokens. Its
   components become the default skin. Behavior is unchanged, and the default
   UI's browser suite (`packages/host/core/browser/`) must pass unchanged.
3. **Write the skins and switch hosts one at a time.** Write the VS Code skin
   from `packages/host/vscode-ui`, pass the conformance suite, and switch the VS
   Code extension's `projectionView` to the shared views with it. Private hosts
   follow with their own skins, each on its own schedule.
4. **Delete the old views.** Remove the duplicated views from
   `packages/host/vscode-ui/src/` and the default UI's views from the core
   package, leaving each skin with only its primitives and tokens.
5. **Measure progress.** Re-run the review's line-similarity metric after each
   step. Progress is fewer counterpart files between the UIs and lower
   similarity among those that remain; the target is that no view file has a
   counterpart in another skin.

## Open questions

- **Package names and compatibility.** `@githubnext/projections-host/ui` is part
  of the core package, which the views will depend on, so it cannot simply
  re-export them. Should it become a deprecated entry point that moves to
  `@githubnext/projections-host-views` with the default skin, and should
  `@githubnext/projections-host-vscode` remain as a name for the VS Code skin
  composed with the views, or be renamed `@githubnext/projections-skin-vscode`
  to match the rule's selector?
- **Contract size.** Should tabs, tables and trees be primitives, or should
  views build them from smaller ones? Tables and trees carry the most keyboard
  behavior, which argues for the contract owning it.
- **Layout measurement.** The VS Code UI measures its toolbar with its own steps
  and hysteresis (`useToolbarLayout`). Is skin density enough for the shared
  toolbar to plan both layouts, or does the contract need control metrics?
- **Where the conformance suite runs.** Should private hosts' results be
  reported back here, and should a contract change wait for their skins?
- **Exceptions format.** Should declared skin exceptions share a format with the
  verification proposal's recorded exceptions?
- **Styling within views.** Views need some layout of their own (grids, gaps,
  stacking). Should that come from tokens alone, or from a minimal layout
  primitive (`Stack`, `Cluster`) in the contract?
