// A captive dependency's paint, the one hue the lifetime bands name themselves: a singleton holding a scoped service
// is a fault in the revision that has it, not a change, so it isn't a change mark (.change-hues.yaml says why).
import type {RendererLegend} from '@githubnext/projections-renderer-kit'
import {captiveSteps, percent} from './constants.js'

/** How strong a captive arrow is drawn, from 0 to 1, rounded as the kit rounds emphasis. */
const share = (captive: number) => Math.round(captive * captiveSteps) / captiveSteps

/**
 * An arrow's paint as far as it is captive (`captive`, 0 to 1): toward the removed hue at the strong width, from its
 * own paint (`paint`, its change's, at `weight`).
 */
export function captivePaint(
  paint: {stroke: string; strokeWidth: string},
  captive: number,
  weight: number,
): {stroke: string; strokeWidth: string} {
  const strength = share(captive)
  return {
    stroke: `color-mix(in srgb, ${paint.stroke} ${(1 - strength) * percent}%, var(--red) ${strength * percent}%)`,
    strokeWidth: `calc(var(--stroke-strong) * ${strength} + var(--stroke) * ${weight * (1 - strength)})`,
  }
}

/** The legend's line for a captive dependency, in the hue its arrow takes. */
export const captiveLegendItem: RendererLegend['items'][number] = {
  label: 'Captive: a singleton holds a scoped service',
  token: 'color-removed',
  shape: 'line',
}
