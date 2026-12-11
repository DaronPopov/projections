// The hue a diff card takes.
import {classifyChange, type ChangeClassification} from '@githubnext/projections-renderer-kit'
import type {DiDiffUnit} from './diff-model.js'

/** The hue a diff card takes: its change's, or the modified hue for a card whose only change is the links it gained or lost. */
export function unitTone(unit: Pick<DiDiffUnit, 'status' | 'renamed' | 'dependencies'>): ChangeClassification | undefined {
  const classification = classifyChange(unit)
  if (classification !== 'unchanged') return classification
  return unit.dependencies.length ? 'modified' : undefined
}
