import {codeSpan} from '@githubnext/projections-schemas'
import {Chip as KitChip} from '@githubnext/projections-renderer-kit/react'
import {proseOf, type Chip, type Item} from './model.js'
import {chipPrefix} from './prose.js'
import {regionOf, type Frame} from './frame.js'
import {Prose} from './breaks.js'

/** A policy's effect as the verb its chip reads. */
const effectVerbs = new Map<unknown, string>([
  ['enforce', 'enforces'],
  ['observe', 'observes'],
  ['unknown', 'unknown effect'],
])

/** How a covering policy acts on a workload, as prose: its strongest effect, and the containers a container selector picks. */
function coverage(chip: Chip): string {
  const effect = chip.subject.entity.data?.effect
  const verb = effectVerbs.get(effect) ?? 'declares no effect'
  const containers = chip.data?.containers
  if (!Array.isArray(containers) || !containers.length) return ` ${verb}`
  return ` ${verb} on ${containers.map((name: unknown) => codeSpan(typeof name === 'string' ? name : JSON.stringify(name))).join(', ')}`
}

/** A chip's subject, as prose: workloads in the extractor's words, binaries and policies as code. */
function subjectProse(chip: Chip): string {
  const entity = chip.subject.entity
  if (entity.kind === 'policy' || entity.data?.subjectKind === 'binary') return codeSpan(entity.label)
  return proseOf(entity.data?.display, entity.label)
}

export function Chips({
  chips,
  frame,
  owner,
  strength,
  empty,
  label,
}: {
  chips: Chip[]
  frame: Frame
  owner: Item
  strength: number
  empty: string
  label: string
}) {
  const named = <span className="rp-side-label">{label} </span>
  if (!chips.length) {
    return (
      <span className="rp-any">
        {named}
        {empty}
      </span>
    )
  }
  const ownerRegion = regionOf(owner)
  return (
    <span className="rp-chips">
      {named}
      {chips.map(chip => {
        const selected = frame.props.selectedId === chip.subject.row.id
        // In the diff a chip arrives or leaves with its relationship; a side-by-side pane marks a subject that is itself added or removed.
        const own = chip.subject.row.status
        const chipChange = () => {
          if (frame.side === 'diff') return chip.change
          return strength > 0 && (own === 'added' || own === 'removed') ? own : ('unchanged' as const)
        }
        const change = chipChange()
        // A chip of an added or removed row arrives or leaves with it: marked by its sign, not a second fill.
        const filled = frame.side === 'diff' && change !== 'unchanged' && change !== ownerRegion
        const prefix = chipPrefix(chip)
        const follow = chip.data?.followChildren === true
        return (
          <KitChip
            key={chip.key}
            className="rp-chip"
            id={chip.subject.row.id}
            selected={selected}
            onSelect={frame.props.onSelect}
            change={change}
            paint={filled}
            sign={frame.side === 'diff'}
            emphasis={change === 'unchanged' ? 0 : strength}
            font="text"
            label={
              <>
                {prefix && <span className="rp-chip-prefix">{prefix} </span>}
                <Prose>{subjectProse(chip)}</Prose>
                {follow && <span className="rp-chip-prefix"> and children</span>}
                {chip.kind === 'covers' && (
                  <span className="rp-chip-prefix">
                    <Prose>{coverage(chip)}</Prose>
                  </span>
                )}
              </>
            }
          />
        )
      })}
    </span>
  )
}
