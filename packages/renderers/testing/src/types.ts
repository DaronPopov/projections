import type {DefaultComparatorOptions, Comparison, Extraction} from '@githubnext/projections-schemas'
import type {
  ColorMode,
  ComparisonMode,
  DrawnSize,
  FilterPayload,
  RendererCapabilities,
  RendererControl,
  RendererLegend,
  SummaryItem,
  RendererOptions,
  RendererFocus,
  RendererProjection,
} from '@githubnext/projections-renderer-sdk/protocol'

/** What a stage presents. Comparisons are computed before loading (in the browser, or by a test). */
export type StageSubject =
  | {mode: 'extraction'; extraction: Extraction}
  | {mode: 'comparison'; before: Extraction; after: Extraction; comparison: Comparison}

/** `auto` follows the host default (`diffEmphasis(progress)`), `off` is 0, a number is used as is. */
export type StageHighlighting = number | 'auto' | 'off'

/** What to present on the stage (`StageApi.load`): the renderer by name, the subject and the host state for `init`. */
export interface StageLoad {
  /** Definition renderer name, matched against the served bundles exactly as hosts do. */
  renderer: string
  subject: StageSubject
  /** The projection `init` names; `kinds` is the definition's kind presentation (`presentation.kinds`). */
  projection?: {id: string; title: string; kinds?: NonNullable<RendererProjection['kinds']>}
  /**
   * The comparison mode to announce in `init`. `'diff'` presents one static
   * comparison: the stage sends no `progress`, and `seek` only waits for a
   * paint, unless `highlighting` is `off` or a number, which the stage sends
   * as one `progress` at 1, as a host does when highlighting is turned off.
   * Other modes, or none, drive the frame through progress.
   */
  comparisonMode?: ComparisonMode
  /** Initial progress; defaults to 1. Extractions always present at 1. */
  progress?: number
  direction?: 1 | -1
  highlighting?: StageHighlighting
  selection?: string | null
  /** The host's focus for the opening view, sent in `init` (`RendererFocus`). */
  focus?: RendererFocus
  /**
   * The host's scope, summary filter and find, sent with `init` as a host that has chosen them before the frame is
   * ready does (see `StageApi.filter` for one sent later).
   */
  filter?: FilterPayload
  options?: RendererOptions
  colorMode?: ColorMode
  reducedMotion?: boolean
  locale?: string
  /**
   * Present the frame as one held pane of side by side or swipe (`RendererEnvironment.pane`), as a host does with
   * `progress` 0 for `before` and 1 for `after`.
   */
  pane?: 'before' | 'after'
  /** `false` presents the frame in a view where nothing can be selected (`RendererEnvironment.selectable`). */
  selectable?: boolean
  /** Frame width in CSS pixels; the page width by default. */
  width?: number
  /**
   * Frame height in CSS pixels: the frame fills it, as a host that sizes its frames does (a tab, a pane). By default
   * the frame follows the height the renderer asks for, as a content-sized host does.
   */
  height?: number
  /**
   * Present in the open frame, with a new `init`, when it shows the same bundle and was itself loaded with `reuse`,
   * rather than in a new frame. Loads that only measure styles use it, so they don't start a renderer process each.
   */
  reuse?: boolean
}

/** How a seek presents its progress: the travel direction and the change highlighting, as `StageLoad` takes them. */
export interface StageSeek {
  direction?: 1 | -1
  highlighting?: StageHighlighting
}

/** A change to the host environment a renderer receives (`RendererEnvironment`); fields left out keep their value. */
export interface StageEnvironment {
  colorMode?: ColorMode
  reducedMotion?: boolean
  locale?: string
  /** One held pane of side by side or swipe (see `StageLoad.pane`); `null` makes the frame a single frame again. */
  pane?: 'before' | 'after' | null
  /** `false`: nothing can be selected in the view (`RendererEnvironment.selectable`). */
  selectable?: boolean
}

/**
 * What the stage has seen of its renderer since it loaded: its status and capabilities, the host state it was last
 * sent, and everything the renderer reported back (paints, selections, steps, legend, summary, controls, opened files,
 * errors and the messages the host rejected).
 */
export interface StageState {
  status: 'waiting' | 'loading' | 'ready' | 'failed'
  /** Bundle the renderer name resolved to. */
  bundle?: string
  capabilities?: RendererCapabilities
  /** The comparison mode announced in `init`, for comparisons loaded with one. */
  comparisonMode?: ComparisonMode
  progress: number
  highlighting: number
  direction: 1 | -1
  /** Last progress the renderer acknowledged painting. */
  rendered?: number
  /** Last selection, from the host or the renderer. */
  selection: string | null
  /** Selections the renderer reported, in order. */
  selections: (string | null)[]
  steps: number[]
  /** The legend the renderer reported for the host to draw, if any (an empty one clears it). */
  legend?: RendererLegend
  /** The words the renderer sent for the host's summary bar, if any (an empty summary clears them). */
  summary?: SummaryItem[]
  /** What the renderer said it draws (its `drawn`) for the documents it was last sent, if it said. */
  drawn?: DrawnSize
  /**
   * What the renderer last said it draws beyond the host's Changes scope (its `scope` message), by row ID, which the host
   * doesn't count as hidden; absent until it says.
   */
  scopeContext?: string[]
  /** The controls the renderer declares (in `ready`, then any `controls` message), which a host would draw. */
  controls: RendererControl[]
  height?: number
  opened: {path: string; line?: number}[]
  errors: string[]
  rejected: string[]
  failure?: string
}

/**
 * Layouts a host keeps across renderer frames, so a check run lays out each picture once: the check probe defines it
 * as `globalThis.projectionsLayouts` in a frame whose stage shares layouts, and the renderer kit's graph layout looks
 * for it. A key names everything its layout depends on; a layout is a structured-cloneable value.
 */
export interface SharedLayouts {
  /** The layout kept for `key`, if the host has one. */
  get: (key: string) => Promise<unknown>
  /** Keeps `layout` for `key`. */
  set: (key: string, layout: unknown) => void
}

/** What the check probe asks the stage about shared layouts, over its port (see `SharedLayouts`). */
export type ProbeLayoutRequest = {layouts: 'get'; id: number; key: string} | {layouts: 'set'; key: string; value: unknown}

/** The stage's answer to a `get`: the layout it keeps, or `undefined`. */
export interface ProbeLayoutAnswer {
  layouts: 'found'
  id: number
  value: unknown
}

/** One measurement the check probe runs inside the renderer document. */
export type ProbeCall =
  | 'samples'
  | 'entities'
  | 'selectable'
  | 'affordances'
  | 'overflow'
  | 'legends'
  | 'selected'
  | 'hovered'
  | 'settle'
  | 'click'
  | 'clickBackground'
  | 'clipping'
  | 'covered'
  | 'identifiers'
  | 'statusText'
  | 'contentTop'
  | 'opening'
  | 'focus'
  | 'selectControls'
  | 'hoverPaint'
  | 'ringNeutral'
  | 'rings'
  | 'ringFocus'
  | 'styles'
  | 'stageSurface'
  | 'stageInsets'
  | 'statusRoom'
  | 'cardInsets'
  | 'stageFrame'
  | 'revealTarget'
  | 'scrollToEnd'
  | 'revealed'
  | 'headerCounts'
  | 'accents'
  | 'dashes'
  | 'frames'
  | 'insets'
  | 'labels'
  | 'pixels'
  | 'lines'
  | 'routes'
  | 'surfaces'
  | 'craft'
  | 'growth'
  | 'paneMarks'
  | 'textBreaks'
  | 'kindLines'
  | 'subjectIcons'
  | 'changedValues'
  | 'labelLines'
  | 'textCuts'
  | 'viewport'

/** An entity element as painted: its box, effective opacity, paint and visible text. */
export interface EntitySample {
  /** `data-entity-id`, with `#n` for its n-th element after the first. */
  key: string
  id: string
  box: [number, number, number, number]
  /**
   * Where its box's corner sits in what scrolls around it: its left and top with the scroll of every container around
   * it (the document's included) added back, so `stable-layout` tells a box that only scrolled from one that moved.
   */
  placed?: [number, number]
  opacity: number
  paint: string
  text: string
  /**
   * The visible text of each part that states a change's status (`data-change-status`, or the kit's badges, status
   * lines and tabs); also in `text`. `quiet-endpoints` reads a status word here as status, and one elsewhere in
   * `text` as status only when the item's own ID, label and data don't hold it.
   */
  status?: string[]
  /** IDs of entity elements nested inside it (a unit's parts), whose emphasis it may show. */
  parts: string[]
  /** The other items it presents (`data-entity-aliases`), such as a project drawn on its target framework's card. */
  aliases?: string[]
  /**
   * Categorical colours it paints, by category key: parts marked
   * `data-projections-category`. Their fill and background read as
   * `category(key)` in `paint`, so a palette ranked over both revisions isn't
   * change emphasis; `neutral-endpoints` instead checks that each key keeps one
   * colour from Before to After.
   */
  categories: Record<string, string>
  /**
   * How it reads across revisions, when it has marks sized by a shared scale (`data-projections-scale`) or a list in
   * the union's order (`data-projections-order`): its paint with those marks' size-bearing lengths taken out, its
   * text, both with the list's items in a canonical order, and each mark's scale and sizes (its box and the lengths
   * its paint draws). The endpoint and diff checks compare this, allowing one factor per scale; checks within one
   * revision compare `paint` and `text` as drawn.
   */
  across?: {paint: string; text: string; scaled: {scale: string; size: [number, number]; lengths: number[]}[]}
  /**
   * Why it is drawn in a form both revisions share, when it or the unit around it says so (`data-projections-union-form`,
   * the kit's `unionFormMark`): `neutral-endpoints` reports how it differs from an unchanged comparison as exempt.
   */
  unionForm?: string
}

/** The links a renderer routes between cards (`data-projections-route`): how many, and those that cross cards. */
export interface RouteMeasurement {
  /** How many routed links the renderer marks. */
  count: number
  /** Each link drawn across cards because no route around them exists, with the IDs of the cards it crosses. */
  crossing: {id: string; crosses: string[]}[]
  /** Each link that crowds its arrowhead or a boundary round cards (see `RouteCraft`). */
  craft?: RouteCraft[]
}

/**
 * How a routed link meets the boundaries round cards (`data-projections-surface="group"`) and the room behind its
 * arrowhead, where it falls short; lengths in its drawing units. Only what it falls short on is set.
 */
export interface RouteCraft {
  /** The link: its `data-entity-id`, or its `data-edge-key`. */
  id: string
  /** The straight run of shaft behind its arrowhead, when shorter than the least: it bends right behind the head. */
  approach?: number
  /** Boundaries whose outline it crosses right behind its arrowhead, leaving the head no room inside. */
  crowded?: string[]
  /** Boundaries whose outline it runs along, and for how long. */
  along?: {boundary: string; length: number}[]
  /** Boundaries whose outline it crosses at a corner. */
  corners?: string[]
  /** Boundaries whose heading (text the boundary draws of its own) it crosses. */
  headings?: string[]
  /** Boundaries it passes through that hold neither of its ends. */
  through?: string[]
}

/** Something a renderer draws outside the kit's marked primitives (see `SurfaceReport`). */
export interface UncheckedSurface {
  /** A line (`edge`), text on a band across its unit (`band`), or text on a chip-like surface outside `pk-label` (`label`). */
  kind: 'edge' | 'band' | 'label'
  /** The element drawing it. */
  element: string
  /** The unit it is in, when it isn't the unit itself. */
  unit?: string
}

/**
 * What a renderer draws outside the kit's marked primitives (`data-projections-surface`, `data-projections-route`), so
 * the checks that read those markers can't see it (probe call `surfaces`): `unchecked` fails the `unchecked-surfaces`
 * check, `exempt` is what the renderer's declared exceptions match, with their reasons, and `invalid` names malformed
 * declarations.
 */
export interface SurfaceReport {
  unchecked: UncheckedSurface[]
  exempt: (UncheckedSurface & {selector: string; reason: string})[]
  invalid: string[]
}

/** Identifier elements (`data-projections-identifier`) as painted: how many are visible, and those not in a monospace font. */
export interface IdentifierMeasurement {
  count: number
  /** Each visible identifier whose computed font isn't monospace: the element, its text and its font family. */
  proportional: string[]
}

/** An entity element's full text for assistive technology and readers: its text, `aria-label` and `title`, visible or not. */
export interface EntityText {
  id: string
  text: string
  /**
   * The visible text of each status part (its words, see `EntitySample.status`) drawn out of view while the entity
   * itself is in view: scrolled or clipped past the edge of a box around it, as a table's status column pushed past
   * its frame by a long cell.
   */
  outOfView?: string[]
}

/** Where the renderer's content starts: the top of its first entity, canvas or marked content region, and which element it is. */
export interface ContentTop {
  top: number
  element: string
  /** How far below the frame top content may start: the stage padding, the host's `stage-inset` or else 12px. */
  allowance: number
}

/**
 * A zoomable canvas (a scroll container marked `data-zoom`) as it opens: its zoom, whether everything it draws is in
 * its visible area, where its content starts, and the smallest text it draws there.
 */
export interface OpeningCanvas {
  /** The scroll container, described. */
  element: string
  /** Its `data-zoom`: the zoom as a multiple of the fitted scale, 1 when fitted. */
  zoom: number
  /** How many drawn entities it holds. */
  entities: number
  /** The visible area: the container's client box within the frame's viewport, as left, top, right, bottom in CSS px. */
  area: [number, number, number, number]
  /** The drawn entities' bounding box, as left, top, right, bottom in CSS px; null when it draws none. */
  content: [number, number, number, number] | null
  /** Drawn entities not wholly inside the visible area, described with their boxes (at most a few). */
  outside: string[]
  /**
   * Where its content starts: the leftmost entity of its top row, described, with its top-left corner in CSS px, and
   * whether the visible area shows the row's top left (that corner), its top centre (the row's top and the middle of
   * its extent, as a centred layout opens), the drawing's top left (the row's top and the leftmost entity's left side),
   * the top left of what the view reaches across (a layout left to right whose top row lies beyond the view's width:
   * the leftmost entity's left side and the top of the entities the view overlaps) or none of them; null when it draws
   * none.
   */
  start: {
    element: string
    corner: [number, number]
    inView: 'top-left' | 'top-centre' | 'drawing-top-left' | 'reached-top-left' | false
  } | null
  /** Cards (entities that hold no other) its visible area's left or top edge cuts through, described with their boxes (at most a few). */
  cut: string[]
  /**
   * The changed entities it draws (marked `data-change`, as the kit's diff marks them): how many, how many show at
   * least in part, and how many wholly, in its visible area.
   */
  changes: {count: number; inView: number; whole: number}
  /** Whether it can scroll: content larger than its client box. */
  scrolls: boolean
  /** The smallest text drawn in it, in CSS px (font size times the scale it is drawn at); null when it draws none. */
  smallestText: number | null
}

/** The zoomable canvases a renderer opens with, and the frame's viewport, CSS px. */
export interface OpeningMeasurement {
  viewport: {width: number; height: number}
  canvases: OpeningCanvas[]
}

/** The theme's token values as this document resolves them, for the styling checks. */
export interface StyleTokens {
  /** Color tokens by name (without `--projections-`), as `rgba(r, g, b, a)`. */
  colors: Record<string, string>
  /** `font-size-*` and `label-font-size`, in px. */
  fontSizes: number[]
  /** `font-family` and `font-family-mono`, as computed. */
  fontFamilies: string[]
  fontWeights: number[]
  /** `space-*`, in px. */
  spaces: number[]
  /** `radius-*` and `label-radius`, in px. */
  radii: number[]
  /** `border-width*`, in px. */
  borderWidths: number[]
}

/** One visible element of the renderer document, as the styling checks see it. */
export interface StyledElement {
  /** A short description, such as `li.card[data-entity-id="a"]`, and its position in document order. */
  element: string
  index: number
  /** Painted colors by property (`color`, `background-color`, `border-top-color`, `fill`, `box-shadow`, …), normalized. */
  colors: Record<string, string>
  /** Set for elements with text of their own: font size in px, family and weight. */
  font?: {size: number; family: string; weight: number; text: string}
  /** Padding, margin and gap in px, by property; auto-centring margins and percentages are left out. */
  spacing: Record<string, number>
  /** Corner radii in px (or `pill` for fully rounded), and border widths in px, of the sides and corners drawn. */
  radii: Record<string, number | 'pill'>
  borders: Record<string, number>
  /** In a categorical-colour part (`data-projections-category`): its colours follow the category palette. */
  category: boolean
}

/** What the styling checks measure in the renderer document (probe call `styles`): the tokens and visible elements. */
export interface StyleMeasurement {
  tokens: StyleTokens
  elements: StyledElement[]
  /** Subtrees exempted with `data-projections-off-system`: the element and the reason given. */
  exemptions: string[]
}

/** A hue family of the theme: a change color, or the accent. */
export type AccentFamily = 'added' | 'removed' | 'modified' | 'moved' | 'accent'

/** A change's hue family: an accent family other than the accent. */
export type ChangeFamily = Exclude<AccentFamily, 'accent'>

/**
 * One item of a held pane that states a status or paints a change hue (probe call `paneMarks`): its status words, and
 * the change hues its edge (all the way round it) and the band behind its shown words are painted in.
 */
export interface PaneMark {
  /** Its `data-entity-id`. */
  id: string
  /** The item's element, described. */
  element: string
  /** Whether it is a card, taller than a chip, pill or tag (which may hang its status in a tab of its own). */
  card: boolean
  /** The status words it states (Added, Removed, Modified, Renamed, Moved), on screen or to assistive technology. */
  words: string[]
  /** Those it shows on screen, each a text of its own (a name that contains one isn't status). */
  shown: string[]
  /** The change hues its edge is drawn in. */
  edge: ChangeFamily[]
  /** The change hues of the surfaces behind its status words: its band, and its own tint. */
  band: ChangeFamily[]
}

/** One hued paint of an element (probe call `accents`): the element, its family, the property and its entity, if any. */
export interface AccentPaint {
  element: string
  family: AccentFamily
  property: string
  entity?: string
}

/**
 * A box whose painted contents reach its rounded corner while its edge is drawn under them, or a kit frame whose
 * `::after` (its edge) a renderer's rule draws in (probe call `frames`).
 */
export interface CoveredFrame {
  /** The box, described. */
  element: string
  /** What fills its corner over its edge, described. */
  fill?: string
  /** The rule drawing in the kit frame's `::after`: its selector and what it sets there. */
  rule?: string
  /**
   * The side where `fill` leaves a gap in the edge the box's other rows draw (`gap`), or draws its own edge against the
   * box's (without `gap`).
   */
  side?: 'left' | 'right'
  gap?: boolean
}

/** A change region whose text of several lines is drawn against its edge (probe call `insets`). */
export interface FlushText {
  /** The region, described. */
  element: string
  /** The side its text comes closest to, and how far from the edge's inside it is, in CSS px. */
  side: 'top' | 'bottom' | 'left'
  gap: number
}

/** Two lines drawn in different colors along one another, so one hides the other (probe call `lines`). */
export interface HiddenLine {
  /** The lines' entities (or the lines), described. */
  line: string
  other: string
  /** How far they run together, in CSS px, and where (the stretch's ends, in the page's CSS px). */
  length: number
  from: {x: number; y: number}
  to: {x: number; y: number}
}

/** A painted box centred in a bar, chip or button off whole pixels (probe call `pixels`). */
export interface OffPixelChild {
  /** The centred box and the bar, chip or button holding it, described. */
  element: string
  holder: string
  /** The axis it is centred on, and its gaps either side (above and below, or left and right), in CSS px. */
  axis: 'vertical' | 'horizontal'
  before: number
  after: number
}

/** A line break inside a word (probe call `textBreaks`). */
export interface WordBreak {
  /** The entity (or element) holding the text, described. */
  element: string
  /** The text either side of the break, the break marked `|`. */
  text: string
  /** A separator on its value's last line but this many CSS pixels from its last character, rather than below it. */
  apart?: number
}

/** Text cut short with an ellipsis where it had room to wrap (probe call `textCuts`). */
export interface TextCut {
  /** The entity (or element) holding the text, described. */
  element: string
  /** The text as drawn, its ellipsis included. */
  text: string
  /** How many lines the text takes: 1 for a box cut on one line, else its wrapped lines. */
  lines: number
}

/** A name drawn beside its value but off the value's first line (probe call `labelLines`). */
export interface LabelLine {
  /** The entity (or element) holding the name, described. */
  element: string
  /** The name and the start of its value, as drawn. */
  label: string
  value: string
  /** How far the middle of the value's first character is below the name's (negative: above), in CSS px. */
  offset: number
}

/** A kind label cut at its start, or cut while its note shows (probe call `kindLines`). */
export interface KindLineCut {
  /** The entity holding the kind label, described. */
  element: string
  /** The kind label as drawn. */
  kind: string
  /** Where it is cut wrongly: at its start, or at its end while its note (`note`) still shows. */
  cut: 'start' | 'before-note'
  note?: string
}

/** A subject icon out of its place (probe call `subjectIcons`). */
export interface SubjectIconPlacement {
  /** The entity (or the line) holding the icon, described. */
  element: string
  /** The icon's name, a subject in the SDK's `subjectIconNames`. */
  icon: string
  /**
   * What is wrong: `exposed` to assistive technology (it isn't `aria-hidden`), `wordless` (no word on its line), or in
   * a `row`, cell, chip, value or status rather than before a section's title or a card's kind word.
   */
  problem: 'exposed' | 'wordless' | 'row'
}

/** A chip, bar or button whose text isn't centred on its capitals (probe call `labels`). */
export interface OffCentreLabel {
  /** The chip, bar or button, described. */
  element: string
  /** The room between its inner top edge and the capitals' top, and between the baseline and its inner bottom edge, in CSS px. */
  above: number
  below: number
  /** Its text is in a box trimmed to its capitals and baseline (`text-box`, the kit's `pk-label`) already. */
  trimmed?: boolean
}

/** A dashed stroke or border on something not marked removed (probe call `dashes`). */
export interface UnremovedDash {
  /** The element (`describe`), with `::before` or `::after` when its pseudo-element draws the dashes. */
  element: string
  /** What draws them: `stroke`, or a border side (`border-top`), or `outline`. */
  property: string
  /** Its longest dash, in CSS px (a border's `dashed` style is a dash of about three widths). */
  dash: number
}

/** A change or accent color drawn inside another's surface (probe call `accents`). */
export interface NestedAccent {
  outer: AccentPaint
  inner: AccentPaint
}

/** The color a renderer paints at one point of its field (probe call `stageSurface`). */
export interface StageSurfaceSample {
  /** Where the point is, in words (`top left`), and its coordinates in CSS px. */
  where: string
  at: string
  /** The painted color, normalized; `transparent` when nothing paints it, `exempt` in a `data-projections-off-system` subtree. */
  color: string
  /** What paints it. */
  element: string
}

/** The renderer's field, sampled just inside the frame's edges, and the stage token (`color-surface-canvas`) as resolved. */
export interface StageSurfaceMeasurement {
  stage: string
  samples: StageSurfaceSample[]
}

/**
 * How evenly the cards, panels and tables on the stage sit in the frame (probe call `stageInsets`): how many outermost
 * ones there are, the first, and the space between their union and the frame's top, sides and the content's end, CSS
 * px, and the host's `stage-inset-top` when it sends one. `fitted` names the zoomable canvas or filling root of a renderer that centres a fitted drawing instead.
 */
export interface StageInsetsMeasurement {
  cards: number
  first?: string
  /** The host's `stage-inset-top`, CSS px: the top the host overlays, which the top inset must at least clear. */
  overlaid?: number
  insets?: {top: number; right: number; bottom: number; left: number}
  fitted?: string
}

/**
 * A counted element (probe call `headerCounts`): one whose header shows how many items it lists
 * (`data-projections-count`), and how many it visibly lists.
 */
export interface HeaderCount {
  /** The counted element, described. */
  element: string
  /** Its heading's text, or its accessible label. */
  title: string
  /** The count it declares, which its header shows. */
  count: number
  /** The text of the label that shows the count (`data-projections-count-label`), when it has one. */
  label?: string
  /** How many items it visibly lists: its listed rows, cards and closed folds' items, or the drawn items it names. */
  listed: number
  /** For a list cut short, how many items it says it is cut from (`data-projections-count-total`). */
  total?: number
  /** For a list cut short, the row IDs it names as what it is cut from (`data-projections-count-source`). */
  source?: string[]
  /** For a list cut short, the IDs of the rows it visibly lists. */
  listedIds?: string[]
}

/** A kit card's insets (probe call `cardInsets`): its content's distance from its top and bottom edges, CSS px. */
export interface CardInsets {
  card: string
  top: number
  bottom: number
}

/**
 * What frames the stage (probe call `stageFrame`): elements whose edge runs along both of the frame's sides, inside its
 * stage padding, and elements other than the document that scroll vertically, each described.
 */
export interface StageFrameMeasurement {
  framing: string[]
  scrollers: string[]
}

/** The unit `stage-frame` selects (probe call `revealTarget`): its ID, and whether it is taller than the frame shows. */
export interface RevealTarget {
  id: string
  tall: boolean
}

/** Where a revealed item starts in the frame (probe call `revealed`), and the top the stage pads, CSS px. */
export interface RevealedItem {
  /** Its first element's top, or `null` when nothing draws it. */
  top: number | null
  allowance: number
}

/** Whether the renderer document scrolls sideways (probe call `overflow`): its widths in CSS px and what sticks out. */
export interface OverflowMeasurement {
  scrollWidth: number
  clientWidth: number
  /** Elements that extend past the right edge, outermost first. */
  offenders: string[]
}

/** How one unit reads at a glance (probe call `craft`), for the craft checks. */
export interface CraftUnitMeasurement {
  /** The unit (`describe`). */
  unit: string
  /** How many characters of text it shows. */
  text: number
  /** Its small boxes around text (chips, pills, tags) that aren't change marks; a selectable one counts half. */
  boxes: number
  /** The first few of those boxes (`describe`). */
  examples: string[]
  /** Pairs of its boxes that face each other with less than a hairline between them, with the gap in CSS px. */
  touching: {a: string; b: string; gap: number}[]
  /**
   * Its boxes nearer than a hairline to the inside of its own frame (a card's border), with the side and the gap in CSS
   * px; only for a unit framed on all four sides, or filled and rounded, and taller than a pill.
   */
  edges?: {box: string; side: string; gap: number}[]
  /**
   * Its lines that add a decorative color (a hue that isn't a change's or a category's) to code or bold, or use all
   * three, with the emphases each uses (`code`, `bold`, `color`); change marks are left out.
   */
  mixed: {line: string; treatments: string[]}[]
}

/** The craft measurements of a renderer document (probe call `craft`). */
export interface CraftReport {
  units: CraftUnitMeasurement[]
  /** Tables whose cells mostly repeat both their row's and their column's heading. */
  tables: {table: string; repeated: number; cells: number; example: string}[]
  /** Status words in a unit that no kit band, status cell or chip holds (`data-projections-surface`), by unit and status element. */
  bands: {card: string; status: string}[]
  /**
   * Text in the wrong font: code (a path, a handler, a flag, an identifier, an expression or a version) in the UI font,
   * or several plain words in the monospace font, by unit.
   */
  fonts: {
    kind: 'code' | 'prose'
    unit: string
    text: string
    shape?: 'path' | 'handler' | 'flag' | 'identifier' | 'expression' | 'version'
  }[]
}

/** A built-in renderer check, by ID; `checkTitles` and `checkDescriptions` describe each. */
export type CheckId =
  | 'neutral-endpoints'
  | 'step-holds'
  | 'highlight-scope'
  | 'diff-changes'
  | 'diff-neutral'
  | 'diff-clipping'
  | 'affordances'
  | 'rings'
  | 'legend'
  | 'summary'
  | 'phone-overflow'
  | 'stage-overflow'
  | 'selection'
  | 'read-only'
  | 'identifiers'
  | 'stable-layout'
  | 'status-text'
  | 'quiet-endpoints'
  | 'extraction-status'
  | 'card-insets'
  | 'header-counts'
  | 'scope-hidden'
  | 'content-top'
  | 'opens-fitted'
  | 'relationships'
  | 'palette'
  | 'stage-surface'
  | 'stage-insets'
  | 'stage-frame'
  | 'type-scale'
  | 'spacing'
  | 'nested-accents'
  | 'dashes-removed'
  | 'frame-edges'
  | 'region-insets'
  | 'label-centring'
  | 'centred-pixels'
  | 'link-routes'
  | 'link-craft'
  | 'touching'
  | 'repeated-headers'
  | 'status-bands'
  | 'pane-marks'
  | 'unchecked-surfaces'
  | 'chip-density'
  | 'mixed-treatments'
  | 'code-font'
  | 'text-breaks'
  | 'kind-lines'
  | 'subject-icons'
  | 'changes-shown'
  | 'label-lines'
  | 'wrap-before-cut'
  | 'drawn-reported'

/**
 * One check's outcome (`runChecks`): `skip` when it doesn't apply to the subject or renderer, `fail` when it found a
 * violation or couldn't load or measure, `advice` when an advisory check (`adviceChecks`) found something to look at
 * that doesn't fail the renderer, `inconclusive` when the renderer document didn't answer a measurement in time (a busy
 * machine, say), which says nothing about the renderer, and how long it took in ms.
 */
export interface CheckResult {
  id: CheckId
  title: string
  status: 'pass' | 'fail' | 'skip' | 'advice' | 'inconclusive'
  /** Why it failed or was skipped, or what was checked. */
  details: string[]
  durationMs: number
}

/**
 * How a check run the stage started (`StageApi.startChecks`) is going, for a caller that can't wait on its promise,
 * such as `projections check` holding it to a time: the first render's time once it's known, the checks that have
 * finished, the one running and for how long, and whether the run has ended (or why it threw).
 */
export interface CheckProgress {
  /** How long the subject's first load took, once it has (`CheckOptions.onLoaded`). */
  firstRenderMs: number | null
  finished: CheckResult[]
  running: {id: CheckId; title: string; elapsedMs: number} | null
  done: boolean
  error: string | null
}

/** The stage the Inspector's fixtures mode exposes as `window.projectionsStage`. */
export interface StageApi {
  load: (request: StageLoad) => Promise<StageState>
  /** Loads a scenario by key (`<source>/<id>`) or unique ID, with its comparator and presentation. */
  loadScenario: (scenario: string, overrides?: Omit<Partial<StageLoad>, 'subject' | 'renderer'>) => Promise<StageState>
  seek: (progress: number, options?: StageSeek) => Promise<StageState>
  select: (id: string | null) => void
  setOptions: (options: RendererOptions) => void
  /** Activates a declared action control, as a host's button would. */
  action: (id: string) => void
  /** Host-side hover, as another pane or the host's table would send it. */
  hover: (id: string | null) => void
  /** The host's scope, summary filter and find (a `filter` message), as a host sends it once the person, or its own
   * default, chooses them. */
  filter: (payload: FilterPayload) => void
  setEnvironment: (environment: StageEnvironment) => void
  /** Resizes the frame; `null` restores the page width. Resolves once the renderer has painted again. */
  setWidth: (width: number | null) => Promise<void>
  /** Runs a probe measurement inside the renderer document. */
  measure: <T = unknown>(call: ProbeCall, args?: unknown) => Promise<T>
  state: () => StageState
  /** What the stage presents now. */
  subject: () => StageSubject
  /** Compares two extractions with the default comparator, in this browser. */
  compare: (before: Extraction, after: Extraction, options?: DefaultComparatorOptions) => Promise<Comparison>
  /** Scenario keys the Inspector loaded, in sidebar order, with any loading errors. */
  scenarios: () => {key: string; id: string; title: string; error?: string}[]
  /**
   * Runs the built-in checks against a scenario in this stage. The frames they load share their layouts
   * (`SharedLayouts`) with every check run in this stage, so each picture is laid out once; `shareLayouts: false` lays
   * out in every frame, as a host does.
   */
  runChecks: (scenario: string, options?: {checks?: CheckId[]; shareLayouts?: boolean; builtInRenderer?: boolean}) => Promise<CheckResult[]>
  /** Starts `runChecks` on a scenario without waiting for it, replacing any earlier run's progress (`checkProgress`). */
  startChecks: (scenario: string, options?: {checks?: CheckId[]; shareLayouts?: boolean; builtInRenderer?: boolean}) => void
  /** How the run `startChecks` started is going. */
  checkProgress: () => CheckProgress
  /** How many layouts the stage's check runs kept, and how many times a frame took one instead of laying out. */
  sharedLayouts: () => {kept: number; reused: number}
}
