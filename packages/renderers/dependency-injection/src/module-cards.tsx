// A large container's modules as drawn (see `foldModules`): each open module's frame, a dotted outline with its name
// as the kit's compound boundaries draw them, and each folded module's card, which opens it in place.
import type {KeyboardEvent} from 'react'
import {contextAttribute, identifier} from '@githubnext/projections-renderer-sdk/presentation'
import {entityAliasesAttribute} from '@githubnext/projections-renderer-sdk/interactions'
import {CardIconGlyph, cardCornerRadius, SvgIcon} from '@githubnext/projections-renderer-kit/react'
import {cardIconRoom, surfaceMark} from '@githubnext/projections-renderer-kit'
import {activate, truncate} from './card.js'
import {foldCardMetrics, moduleFrameLabel} from './constants.js'
import {foldCard, foldCount} from './fold-card.js'
import {advance} from './geometry.js'
import {frameHeading, type ModuleFrame} from './module-frames.js'
import type {DiFold} from './modules.js'

/** Each open module's frame, under the cards: a frame the person opened from its fold folds again from its label. */
export function ModuleFrames({frames, onFold}: {frames: readonly ModuleFrame[]; onFold: (fold: string) => void}) {
  return (
    <g className="di-modules">
      {frames.map(frame => {
        const fold = frame.fold
        const folds = fold
          ? {
              role: 'button',
              tabIndex: 0,
              'aria-expanded': true,
              'aria-label': `Fold module ${frame.module} again`,
              'data-projections-action': '',
              onClick: () => onFold(fold),
              onKeyDown: (event: KeyboardEvent) => activate(event, () => onFold(fold)),
            }
          : {}
        return (
          <g key={frame.module} className="di-module" data-module={frame.module} {...surfaceMark('group')}>
            <rect className="di-module-frame" x={frame.x} y={frame.y} width={frame.width} height={frame.height} />
            <text
              className="node-label di-module-label"
              x={frame.x + moduleFrameLabel.x}
              y={frame.y + moduleFrameLabel.baseline}
              {...folds}
            >
              {frameHeading}
              <tspan {...identifier}>
                {truncate(frame.module, Math.floor((frame.width - 2 * moduleFrameLabel.x) / advance.contract) - frameHeading.length)}
              </tspan>
            </text>
          </g>
        )
      })}
    </g>
  )
}

/**
 * A fold's card, drawn as `unit` (at its centre, its top edge where its row's cards start), which opens its module: one
 * line, quieter than the cards round it, as the kit draws a compact card (#660's `CompactCardFace`): the module icon,
 * how many unchanged registrations it holds, and the expander. Its module's name is its frame's label, whether the rest
 * of the module is drawn open round it (`partial`) or not. TODO(#660): draw the kit's `CompactCard` once #660 exports it.
 */
export function FoldCard({
  unit: {id, x, top: cardTop, width, height, parts},
  fold: {module, registrations: count},
  opened,
  onOpen,
}: {
  /** Where it is drawn (its centre across, its top edge), its size (`foldCard`), and the parts it stands for. */
  unit: {id: string; x: number; top: number; width: number; height: number; parts: readonly string[]}
  fold: DiFold
  /**
   * Whether the person opened its module though the cap left all of it out (`keepOpened`): activating it folds the
   * module again, so it says so, and is expanded.
   */
  opened: boolean
  onOpen: (fold: string) => void
}) {
  const {inset, expander, baseline} = foldCardMetrics
  const left = -width / 2
  const holds = foldCount(count)
  return (
    <g
      transform={`translate(${x} ${cardTop + height / 2})`}
      className="di-card di-fold pk-compact"
      data-unit-id={id}
      data-entity-id={id}
      // The host finds a folded service, registration or implementation on its fold's card: selected, annotated or
      // matched by a filter there.
      {...{[entityAliasesAttribute]: JSON.stringify(parts)}}
      data-projections-unit=""
      {...surfaceMark('card')}
      // Its own action, opening its module, in a read-only view too (the kit's selection rule).
      data-projections-action=""
      role="button"
      tabIndex={0}
      aria-expanded={opened}
      aria-label={opened ? `Fold module ${module} again` : `Show the ${holds} of module ${module}`}
      onClick={event => {
        event.stopPropagation()
        onOpen(id)
      }}
      onKeyDown={event => activate(event, () => onOpen(id))}
    >
      <title>{holds}</title>
      <rect
        className="di-card-surface"
        data-projections-edge=""
        x={left}
        y={-height / 2}
        width={width}
        height={height}
        rx={cardCornerRadius}
      />
      <CardIconGlyph name="module" x={left + inset} baseline={baseline} />
      {/* What the comparison folds, not what one revision alone would: it describes the view, so checks that compare a
          card across revisions leave it out. */}
      <text className="node-compact-label" x={left + inset + cardIconRoom} y={baseline} {...{[contextAttribute]: ''}}>
        {foldCard(holds).label}
      </text>
      <g className="node-expander">
        <SvgIcon name={opened ? 'collapse' : 'expand'} x={width / 2 - inset - expander} y={-expander / 2} size={expander} />
      </g>
    </g>
  )
}

/** The fold cards among `units`, each drawn from the top edge `top` gives it (its routing box's), opening its module. */
export function FoldCards<Unit extends {id: string; x: number; width: number; height: number; unit: {parts: readonly string[]}}>({
  units,
  folds,
  open,
  top,
  onOpen,
}: {
  units: readonly Unit[]
  folds: ReadonlyMap<string, DiFold>
  /** The folds the person opened (`useOpenModules`): one drawn here is a module the cap left out whole. */
  open: ReadonlySet<string>
  top: (unit: Unit) => number
  onOpen: (fold: string) => void
}) {
  return units.flatMap(unit => {
    const fold = folds.get(unit.id)
    return fold
      ? [
          <FoldCard
            key={unit.id}
            unit={{id: unit.id, x: unit.x, top: top(unit), width: unit.width, height: unit.height, parts: unit.unit.parts}}
            fold={fold}
            opened={open.has(unit.id)}
            onOpen={onOpen}
          />,
        ]
      : []
  })
}
