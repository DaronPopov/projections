// A sibling block's tray: an inset well its cards sit in, which its shared relationships enter and leave, captioned
// with how many cards it holds and, while their changes are emphasized, how many of them each change touches.
import {humanizeKind} from '@githubnext/projections-renderer-sdk/presentation'
import {classifyChange, statusGlyphs, statusLabels, type ChangeClassification} from '../../emphasis.js'
import type {TransitionBlock, TransitionNode} from '../../graph-transition.js'
import {blockPadding} from '../../layout/blocks.js'
import {displayed} from './cards.js'
import type {Drawing} from './drawing.js'

/** The caption's baseline below the tray's top edge: centred in the band above the cards. */
const captionBaseline = 24
const changeOrder: readonly ChangeClassification[] = ['added', 'removed', 'modified', 'renamed']

/** How many cards of what: `11 tools`, or `6 entities` for cards of several kinds. */
function countWords(members: readonly TransitionNode[], total: number, locale?: string): string {
  const [kind, ...others] = new Set(members.map(node => displayed(node).kind))
  const noun = kind !== undefined && !others.length ? humanizeKind(kind) : {singular: 'entity', plural: 'entities'}
  return `${total.toLocaleString(locale)} ${total === 1 ? noun.singular : noun.plural}`
}

export function BlockTray({block, nodes, drawing}: {block: TransitionBlock; nodes: ReadonlyMap<string, TransitionNode>; drawing: Drawing}) {
  const {props} = drawing
  const members = block.members.map(id => nodes.get(id)).filter(node => node !== undefined)
  if (!members.length) return null
  // The changes its cards show now, each counted once.
  const counts = new Map<ChangeClassification, number>()
  for (const node of members) {
    const change = classifyChange(node)
    if (change === 'unchanged' || props.emphasis(node) <= 0.01) continue
    counts.set(change, (counts.get(change) ?? 0) + 1)
  }
  const changes = changeOrder.flatMap(change => {
    const count = counts.get(change)
    return count === undefined ? [] : [{change, count: count.toLocaleString(props.locale)}]
  })
  const words = countWords(members, block.members.length, props.locale)
  const left = block.x - block.width / 2,
    top = block.y - block.height / 2
  const receded = members.every(node => drawing.receded(node.id))
  const description = changes.map(({change, count}) => `${count} ${statusLabels[change].toLowerCase()}`)
  return (
    <g
      className={`graph-block${receded ? ' receded' : ''}`}
      data-graph-block={block.key}
      opacity={block.opacity}
      role="group"
      aria-label={description.length ? `${words}, ${description.join(', ')}` : words}
    >
      <rect className="graph-block-tray" x={left} y={top} width={block.width} height={block.height} />
      <text className="graph-block-caption" x={left + blockPadding.side} y={top + captionBaseline} aria-hidden="true">
        {words}
        {changes.map(({change, count}) => (
          <tspan key={change} className={`graph-block-change ${change}`}>
            {` ${statusGlyphs[change]}${count}`}
          </tspan>
        ))}
      </text>
    </g>
  )
}
