// Where each open module's frame is drawn (see `foldModules`): around the cards drawn for its units, as placed.
import {moduleFrameLabel, moduleFrameMetrics} from './constants.js'
import type {Enclosure} from './card.js'
import {advance} from './geometry.js'

/** What a frame's label says before the module's name. */
export const frameHeading = 'Module '

/** A card's box: its left and top edges, width and height. */
export interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** An open module's frame: its name and its box, the label's band at its top. */
export interface ModuleFrame extends Box {
  module: string
  /** The card ID of the fold that opened it, when the person opened a folded module, which folds it again. */
  fold?: string | undefined
}

/**
 * Each of `groups`' frames: the box round its cards' `boxes`, `moduleFrameMetrics.pad` out from them, and the label's
 * band (`header`) above them. A module none of whose cards is drawn has no frame. `opened` names the modules the
 * person opened, by the fold card that opens each.
 */
export function moduleFrames(
  groups: ReadonlyMap<string, readonly string[]>,
  boxes: ReadonlyMap<string, Box>,
  opened: ReadonlyMap<string, string> = new Map(),
): ModuleFrame[] {
  const {pad, header} = moduleFrameMetrics
  return [...groups].flatMap(([module, ids]) => {
    const drawn = ids.flatMap(id => boxes.get(id) ?? [])
    if (!drawn.length) return []
    const left = Math.min(...drawn.map(box => box.x)) - pad
    const top = Math.min(...drawn.map(box => box.y)) - header
    const right = Math.max(...drawn.map(box => box.x + box.width)) + pad
    const bottom = Math.max(...drawn.map(box => box.y + box.height)) + pad
    return [{module, fold: opened.get(module), x: left, y: top, width: right - left, height: bottom - top}]
  })
}

/** The frames as the router keeps arrows out of them (`routeLinks`): each round its module's cards, `groups`. */
export function frameEnclosures(frames: readonly ModuleFrame[], groups: ReadonlyMap<string, readonly string[]>): Enclosure[] {
  return frames.map(frame => ({
    id: `frame:${frame.module}`,
    box: {x: frame.x, y: frame.y, width: frame.width, height: frame.height},
    members: new Set(groups.get(frame.module)),
  }))
}

/**
 * Each frame's label as the router keeps arrows off it (`routeLinks`): its text's box, an enclosure no card is a member
 * of, so every arrow keeps out of it; and, for each card in the row under a label, the left edge of the room right of
 * the label where arrows into the card arrive, so their straight runs into it never cross the label.
 */
export function frameHeadings(
  frames: readonly ModuleFrame[],
  groups: ReadonlyMap<string, readonly string[]>,
  boxes: ReadonlyMap<string, Box>,
): {labels: Enclosure[]; arrivals: Map<string, number>} {
  const {x, baseline, ascent, descent, clearance} = moduleFrameLabel
  const labels: Enclosure[] = []
  const arrivals = new Map<string, number>()
  for (const frame of frames) {
    const text = Math.min((frameHeading.length + frame.module.length) * advance.contract, frame.width - 2 * x)
    const box = {x: frame.x + x, y: frame.y + baseline - ascent, width: text, height: ascent + descent}
    labels.push({id: `heading:${frame.module}`, box, members: new Set()})
    for (const id of groups.get(frame.module) ?? []) {
      const card = boxes.get(id)
      // A card under the label: in its frame's first row, across from the label.
      if (!card || card.y > frame.y + moduleFrameMetrics.header + 1 || card.x > box.x + box.width) continue
      arrivals.set(id, box.x + box.width + clearance)
    }
  }
  return {labels, arrivals}
}

/**
 * What the router keeps arrows clear of round the frames (`routeLinks`' last arguments): the frames of modules an
 * arrow doesn't join (`frameEnclosures`) and every frame's label, and where arrows into the cards under a label arrive
 * from (`frameHeadings`).
 */
export function frameRouting(
  frames: readonly ModuleFrame[],
  groups: ReadonlyMap<string, readonly string[]>,
  boxes: ReadonlyMap<string, Box>,
): [Enclosure[], Map<string, number>] {
  const {labels, arrivals} = frameHeadings(frames, groups, boxes)
  return [[...frameEnclosures(frames, groups), ...labels], arrivals]
}
