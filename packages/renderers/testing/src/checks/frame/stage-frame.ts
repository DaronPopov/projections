// The check that nothing frames the stage: no edge along the frame's sides, no scroller inside the document, and a tall
// item revealed from its start (probe calls `stageFrame`, `revealTarget`, `scrollToEnd` and `revealed`).
import type {RevealedItem, RevealTarget, StageFrameMeasurement, StageSubject} from '../../types.js'
import type {CheckDriver} from '../catalog.js'
import {frameSlack, revealWait, stageFrameHeight} from '../../constants.js'
import {primaryMode, limit, type Checks} from '../support.js'

/** One state's framing edges and nested scrollers, as failures that say where they were found and the fix. */
function frameFailures(measured: StageFrameMeasurement, where: string): string[] {
  return [
    ...measured.framing.map(
      element =>
        `${where}, ${element} draws an edge along both sides of the frame, inside its stage padding: a box around the whole stage, which the host's frame already edges. Stand cards and groups on the stage at its padding (the kit's ContentView), and draw no border, outline, shadow or ring on the document or its root.`,
    ),
    ...measured.scrollers.map(
      element =>
        `${where}, ${element} scrolls vertically inside the document: a scroller nested in the stage's own. Let the document scroll (no fixed height with overflow on a root or panel); only a zoomable canvas (data-zoom) pans in a scroller of its own.`,
    ),
  ]
}

/**
 * With a unit selected by the host (the tallest), nothing frames the stage either: a ring is the unit's, never the
 * document's. A unit taller than the frame, selected while the document is scrolled to its end, is revealed from its
 * start: its first element within the stage's top padding. No failures when nothing is drawn to select.
 */
async function selectedFailures(driver: CheckDriver, where: string): Promise<string[]> {
  const target = await driver.measure<RevealTarget | null>('revealTarget')
  if (target === null) return []
  const {id, tall} = target
  if (tall) await driver.measure('scrollToEnd')
  await driver.select(id)
  await driver.sleep(revealWait)
  await driver.measure('settle')
  const failures = frameFailures(await driver.measure<StageFrameMeasurement>('stageFrame'), `With "${id}" selected`)
  const {top, allowance} = await driver.measure<RevealedItem>('revealed', id)
  await driver.select(null)
  if (!tall || (top !== null && top >= -frameSlack && top <= allowance + frameSlack)) return failures
  const at = top === null ? 'not drawn' : `${top}px from the frame top`
  return [
    ...failures,
    `${where}, selecting "${id}" (taller than the frame) from the host leaves its start ${at}, not within the stage's top padding (${allowance}px): reveal an item that doesn't fit from its start, its header in view (the SDK's reveal does), never centred with both its ends out of view.`,
  ]
}

export const stageFrameChecks: Pick<Checks, 'stage-frame'> = {
  async 'stage-frame'(driver: CheckDriver, subject: StageSubject, {modes}) {
    const failures: string[] = []
    await driver.load(subject, {progress: 1, height: stageFrameHeight, ...primaryMode(subject, modes)})
    await driver.measure('settle')
    failures.push(...frameFailures(await driver.measure<StageFrameMeasurement>('stageFrame'), 'At rest'))
    failures.push(...(await selectedFailures(driver, 'In a frame of fixed height')))
    return failures.slice(0, limit)
  },
}
