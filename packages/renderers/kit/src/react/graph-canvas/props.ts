// The graph canvas's props, controls, pace and entity limit.
import type {Entity, Relationship} from '@githubnext/projections-schemas'
import type {EntityChange} from '@githubnext/projections-renderer-sdk/presentation'
import type {StatusPart} from '../../emphasis.js'
import type {TransitionNode} from '../../graph-transition.js'
import type {KindLineText} from '../../card-text.js'
import type {RendererProps} from '../shell/props.js'
import type {FieldLine} from '../../diff/lines.js'
import {zoomControls} from '../../zoom.js'
import type {CardAccent, CardBadge} from '../../graph-canvas/badges.js'
import type {EdgeLabelStudy, KindLabel} from '../../graph-canvas/edge-labels.js'
export {graphCanvasPace, graphEntityLimit} from '../../constants.js'

/**
 * Zoom actions the host draws for a `GraphCanvas` (the kit's `zoomControls`);
 * pass them as `mountRenderer(…, {controls: graphCanvasControls})`. The canvas
 * opens fitted, everything in view, unless that draws text below the kit's
 * `openingFloorPx`: then it opens at that floor on its top row and scrolls.
 * Pinch and Ctrl/⌘-wheel zoom stay in the frame, and a zoomed canvas scrolls
 * to pan.
 */
export const graphCanvasControls = zoomControls

/**
 * Props of `GraphCanvas`: the renderer's own props, passed through, and how the graph lays out and labels its cards.
 * Everything but the renderer props is optional; the defaults draw every entity as a card of its kind.
 */
export interface GraphCanvasProps extends RendererProps {
  /** The layers' direction: `vertical` (the default) runs top to bottom, `horizontal` left to right. */
  orientation?: 'vertical' | 'horizontal'
  /**
   * Group containment-only entities into boundaries: `true` for modules
   * (architecture), or the kinds that may become boundaries.
   */
  compound?: boolean | readonly string[]
  /** Entity rows to present, for example after a search; defaults to every row. */
  visibleIds?: ReadonlySet<string> | undefined
  /**
   * A short code identifier drawn in monospace at the right of a card's kind
   * line, such as a package version. When it differs between revisions, the
   * two crossfade with the card's own step; in the diff, a modified card shows
   * `was → now`, or, when only one revision has a detail, strikes it where it
   * went away and marks it new where it appeared.
   */
  detail?: ((entity: Entity) => string | undefined) | undefined
  /**
   * Most lines a card's label takes (default 1). A label longer than the widest card holds on one line wraps after its
   * dots, slashes and other separators onto up to this many lines (see `cardLabelLines`), the last ending in an
   * ellipsis if that isn't enough, instead of being cut on one; the card grows a line (`cardTextMetrics.labelLine`) for
   * each line beyond the first either revision needs, and the graph's shared card width holds only its labels' widest
   * wrapped line, so a graph of long dotted names (`Microsoft.Extensions.Logging.Abstractions`) is narrower and shows
   * them whole. A file card's path stays on one line; a diff card's label wraps whole, however many lines it takes, but
   * its width likewise holds only the widest line of the block it wraps onto in this many lines.
   */
  labelLines?: number | undefined
  /**
   * Other items a row's card presents besides its own, by their IDs, such as a project drawn on its one target
   * framework's card: the card carries them in `data-entity-aliases` (the SDK's `entityAliasesAttribute`), so the
   * host's hover, selection, filter and annotations of them find it. The card still reports its own row's ID.
   */
  aliases?: ((id: string) => readonly string[] | undefined) | undefined
  /** Cards whose label is human language rather than an identifier (for example a summary card), drawn in sans. */
  prose?: ((entity: Entity) => boolean) | undefined
  /**
   * Presentation-only cards and links that stand for no extracted entity or
   * relationship, such as a summary of collapsed items: drawn and activated
   * (through `onSelect`) like the others, but carrying no selection ID
   * (`data-graph-synthetic` instead of `data-entity-id`), so hosts never see them.
   */
  synthetic?: ((id: string) => boolean) | undefined
  /**
   * What `model` is a view of, when a renderer derives it (for example with
   * groups expanded or collapsed): while a new model of the same document is
   * laid out, the current layout stays on screen, and keyboard focus with it,
   * instead of the loading state.
   */
  source?: unknown
  /**
   * A synthetic card's accessible name and, for one that opens or closes a
   * group of cards, whether that group is open (`aria-expanded`). Defaults to
   * `Show` and the card's label.
   */
  syntheticAction?: ((entity: Entity) => {label: string; expanded?: boolean} | undefined) | undefined
  /**
   * A card's kind line (and a boundary's heading) instead of the entity's
   * kind, for example a resource type. `identifier` draws it in the monospace
   * font. `note` follows it in the text font (`aws_db_instance · Replace`).
   * The kind is the more important label: where the two don't fit, the note
   * gives way first (to the tooltip), and a kind still too long is cut at its
   * end.
   */
  kindLine?: ((entity: Entity) => KindLineText | undefined) | undefined
  /**
   * Cards that hold changes drawn on them rather than changing themselves, such as an unchanged card presenting
   * changed items folded into it (`aliases`): drawn neutral (`pk-holds-changes`), as a boundary holding changed cards
   * is, so change colors never nest. Its status words still say what it holds (`describeStatus`).
   */
  holdsChanges?: ((id: string) => boolean) | undefined
  /** The domain's wording of a row's change in its status footer and accessible name (see `StatusPart`). */
  describeStatus?: ((node: TransitionNode) => StatusPart[] | undefined) | undefined
  /**
   * Entity rows to bring forward, for example what depends on the selection:
   * other cards and relationships recede. `label` says what is highlighted,
   * for people who don't see the graph, in a strip under it. Passing `focus`,
   * as `undefined` while nothing is focused, keeps that strip from the start,
   * so a focus never refits the graph.
   */
  focus?: {ids: ReadonlySet<string>; label: string} | undefined
  /**
   * Diff mode's field changes of a modified entity, drawn inline on its card
   * (the name, then the old value struck through and the new one), which
   * grows to hold them: at most three, then a count of the rest. Values are
   * shown verbatim and whole (see `diffCardText`).
   */
  changedFields?: ((row: EntityChange<Entity>) => readonly FieldLine[] | undefined) | undefined
  /**
   * Diff mode's field changes of a modified relationship (a dependency's version range, a call's weight), drawn on the
   * card it points to after that card's own, each led by the card it comes from (`← checkout version`), and by its
   * kind when relationships of more than one kind join the two cards (`← web (waits-for) conditional`): by default
   * every data field that changed (`relationshipLines`). A relationship whose ends changed is drawn as its old and new
   * routes instead. `false` draws none, for a renderer that shows them another way.
   */
  changedRelationshipFields?: ((row: EntityChange<Relationship>) => readonly FieldLine[] | undefined) | false | undefined
  /**
   * Short facts drawn as badges in rows under a card's text, such as a data field's values: the card grows a row for
   * each row of badges either revision needs. They crossfade with the card's own step when they change; in the diff,
   * badges a modified card gained or lost are marked added or removed. A badge is code, in monospace (`network`), or
   * `{text, prose: true}` for human words, in sans (`property tests`). Pass a stable function: a new one lays out again.
   */
  badges?: ((entity: Entity) => readonly CardBadge[] | undefined) | undefined
  /**
   * A few words under a card's label, such as what the entity is for: human text in sans, wrapped to the card on at
   * most `subtitleMetrics.lines` lines and ending in an ellipsis when longer (the tooltip has it whole). The card grows
   * a line for each line either revision needs; a changed one crossfades with the card's own step. Pass a stable
   * function: a new one lays out again.
   */
  subtitle?: ((entity: Entity) => string | undefined) | undefined
  /**
   * A small icon before a card's kind line, and before a boundary's heading, that says at a glance what the entity
   * is: a name in `cardIconNames` (a subject of the SDK's icon vocabulary, such as `package`, `job` or `schema`, which
   * draws the host's icon for it, or a Lucide name such as `terminal`), drawn 14 units square in the muted text color,
   * always beside the kind line's word. Any other name draws nothing, so a renderer may pass a data field's value as it is; the kind line
   * keeps room for the icon wherever either revision has one. A changed icon crossfades with the card's own step;
   * the diff shows the After revision's. Pass a stable function: a new one lays out again.
   */
  icon?: ((entity: Entity) => string | undefined) | undefined
  /** A card's accent: a band in its paint along the card's leading edge, its meaning in the card's accessible name. */
  accent?: ((entity: Entity) => CardAccent | undefined) | undefined
  /**
   * Edge labels (design study, `EdgeLabelStudy`): which relationships carry a pill naming their kind or change, and how
   * parallel ones are labelled. Unset reads the study's page-wide setting (`edgeLabelStudy`), which is none.
   */
  edgeLabels?: EdgeLabelStudy | undefined
  /** A relationship kind in words, for edge labels (default `kindWords`: `waits-for` → `waits for`). */
  relationshipKindName?: ((kind: string) => string) | undefined
  /**
   * A relationship kind's declared label, from a vocabulary the extraction declares (`relationshipKindLabels`): edge
   * labels name the kind with it, in monospace when it is code, before `relationshipKindName`.
   */
  relationshipKindLabel?: ((kind: string) => KindLabel | undefined) | undefined
  /** A relationship's paint while its change isn't emphasized, such as a color per relationship kind. */
  relationshipColor?: ((relationship: Relationship) => string | undefined) | undefined
  /**
   * What the next view of the same document (`source`) keeps in place, when the person changed the view by activating
   * a card, such as a summary card that expands its group: see `GraphAnchor`. Pass a new object for each activation.
   */
  anchor?: GraphAnchor | undefined
}

/**
 * The card a person activated to change the view, and what stands in its place in the next view: the same card, or
 * the one that replaces it (the boundary a summary card expands into). When the next view is laid out, the canvas keeps
 * the zoom, keeps `to`'s top left corner where `from`'s was on screen, and moves the cards from where they were to
 * where they go while the cards the view reveals fade in.
 */
export interface GraphAnchor {
  /** The activated card's ID, in the view drawn when it was activated. */
  from: string
  /** The ID of what stands in its place in the next view. */
  to: string
}
