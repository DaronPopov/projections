// How many step slots each comparison step takes in the lifetime bands (`MountOptions.stepSlots`): none for a step that
// changes nothing the bands draw, and a captive beat's for a step whose card moves make a dependency captive or release
// one. The composition keeps one slot per step.
import type {DependencyInjectionExtraction} from '@githubnext/projections-schemas'
import type {ComparisonModel} from '@githubnext/projections-renderer-kit'
import type {StepSlotsOf} from '@githubnext/projections-renderer-kit/react'
import {captiveIn} from './band-frames.js'
import {captiveBeatSlots} from './constants.js'
import {diCardHeight} from './geometry.js'
import {diLayoutOf} from './lifetime-bands.js'
import {stepFollowers} from './transition.js'
import {diUnion} from './union.js'

/**
 * The bands' step slots (`StepSlotsOf`). A step whose rows no card or arrow follows (a removed implementation that a
 * card swaps in a later step, say) takes none, so playback spends no time on it. A step that moves a card between bands
 * and so makes one of its dependencies captive, or releases one, takes `captiveBeatSlots`: its cards travel and land,
 * then the captive arrows turn (`createBandTransition`). The rest take one, as does every step of the composition.
 */
export const diStepSlots: StepSlotsOf = (steps, {model, controls, travel}) => {
  if (diLayoutOf(controls) !== 'lifetimes') return []
  const union = diUnion(model as ComparisonModel<DependencyInjectionExtraction>, diCardHeight(true))
  const stepOf = new Map<string, number>()
  for (const [index, step] of steps.entries()) for (const id of [...step.entities, ...step.relationships]) stepOf.set(id, index)
  // Forward steps come in order; an explicit reverse order's come from progress 1 down.
  const {unitPart, linkRow} = stepFollowers(union, new Map([...stepOf].map(([id, index]) => [id, travel * index])))
  const drawn = new Set([...unitPart.values(), ...linkRow.values()].flatMap(row => stepOf.get(row) ?? []))
  const moved = (id: string) => {
    const [a, b] = [union.before.get(id), union.after.get(id)]
    return !!a && !!b && a.lifetime !== b.lifetime
  }
  const beats = new Set(
    union.links
      .filter(({link}) => captiveIn(union, 'before', link.from, link.to) !== captiveIn(union, 'after', link.from, link.to))
      .flatMap(({link}) => [link.from, link.to].filter(moved).flatMap(id => stepOf.get(unitPart.get(id) ?? id) ?? [])),
  )
  return steps.map((_, index) => {
    if (!drawn.has(index)) return 0
    return beats.has(index) ? captiveBeatSlots : undefined
  })
}
