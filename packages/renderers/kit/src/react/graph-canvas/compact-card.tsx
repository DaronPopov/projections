// A compact card's face (`GraphCanvasProps.compact`): one quiet line, an icon, a label and an expander. The graph
// canvas draws it for its compact cards, and a renderer that draws its own SVG cards can draw it too (`CompactCard`).
import type {KeyboardEvent, MouseEvent} from 'react'
import {cardIconRoom, type CardIconName} from '../../card-icons.js'
import {compactCard, compactCardMetrics} from '../../graph-canvas/compact-card.js'
import {capMiddle, cardCornerRadius, expanderMetrics} from '../../constants.js'
import {SvgIcon} from '../icons.js'
import {CardIconGlyph} from './card-icon.js'

/** What a compact card shows. */
export interface CompactCardFaceProps {
  /** Its text, such as `2 unchanged packages`, cut short to fit as `compactCard` sizes it. */
  label: string
  /** The icon at its left, such as its members' kind's. */
  icon?: CardIconName | undefined
  /** Whether what it stands for is open (a collapse icon), or closed (expand); no expander when undefined. */
  expanded?: boolean | undefined
  /** The theme's card text size over the default (see `GraphCardText.textScale`). */
  textScale?: number | undefined
  /** The widest it may be (see `CompactCardText.max`). */
  max?: number | undefined
}

/**
 * A compact card's surface and its one line, centred on the origin and sized by `compactCard`: the icon at its left
 * inset, the label after it in the text font, and the expander, when it has one, at its right inset. It has no kind
 * line and no status footer: what it stands for has no change. Drawn inside a `.graph-node.pk-compact` (as
 * `CompactCard` and the graph canvas draw it), it is quieter than the cards around it.
 */
export function CompactCardFace({label, icon, expanded, textScale, max}: CompactCardFaceProps) {
  const card = compactCard({label, icon: icon !== undefined, expander: expanded !== undefined, textScale, max})
  const {width, height} = card
  const left = -width / 2 + compactCardMetrics.inset
  return (
    <>
      <rect
        className="node-surface"
        data-projections-edge=""
        x={-width / 2}
        y={-height / 2}
        width={width}
        height={height}
        rx={cardCornerRadius}
      />
      {icon !== undefined && <CardIconGlyph name={icon} x={left} baseline={capMiddle} />}
      <text className="node-compact-label" x={left + (icon === undefined ? 0 : cardIconRoom)} y={capMiddle}>
        {card.label}
      </text>
      {expanded !== undefined && (
        <g className="node-expander">
          <SvgIcon
            name={expanded ? 'collapse' : 'expand'}
            x={width / 2 - compactCardMetrics.inset - expanderMetrics.size}
            y={-expanderMetrics.size / 2}
            size={expanderMetrics.size}
          />
        </g>
      )}
    </>
  )
}

/** A compact card as its own control, for a renderer that draws its own SVG cards. */
export interface CompactCardProps extends CompactCardFaceProps {
  /** The card's centre, across. */
  x: number
  /** The card's centre, down. */
  y: number
  /** Its accessible name, such as `Show 2 unchanged packages`; its label by default. */
  action?: string | undefined
  /** Activating it (a click, Enter or Space), such as to open or fold what it stands for. */
  onActivate: () => void
}

/**
 * A compact card (`CompactCardFace`) at `x`, `y`, as a button: named for what activating it does, `aria-expanded` when
 * it has an expander, and activated by a click, Enter or Space. Its size is `compactCard`'s, so lay it out at that.
 */
export function CompactCard({x, y, action, onActivate, ...face}: CompactCardProps) {
  return (
    <g
      className="graph-node pk-compact"
      transform={`translate(${x} ${y})`}
      role="button"
      tabIndex={0}
      aria-label={action ?? face.label}
      aria-expanded={face.expanded}
      onClick={(event: MouseEvent) => {
        if (event.detail <= 1) onActivate()
      }}
      onKeyDown={(event: KeyboardEvent) => {
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        onActivate()
      }}
    >
      <title>{face.label}</title>
      <CompactCardFace {...face} />
    </g>
  )
}
