/*
 * The check probe. The Inspector's fixtures mode injects this script into
 * every renderer document it serves, so the checks can measure what the
 * renderer painted. The host connects with `{projectionsProbe: 0, type:
 * 'connect'}` and a transferred MessagePort; requests and replies travel only
 * on that port, never on the window the renderer protocol uses.
 */
import {
  affordanceFailures,
  mutedStatuses,
  nestedAccents,
  unremovedDashes,
  offCentreLabels,
  offPixelChildren,
  hiddenLines,
  clickBackground,
  clickEntity,
  clippedContent,
  contentTop,
  focusFailures,
  focusableSelectControls,
  hoverPaint,
  entityTexts,
  identifierFonts,
  linkRoutes,
  craft,
  entitySamples,
  hoveredEntities,
  horizontalOverflow,
  legends,
  opening,
  selectedEntities,
  ringFailures,
  ringFocusFailures,
  ringNeutral,
  coveredFrames,
  claimedOverlays,
  settle,
  stageInsets,
  stageSurface,
  styleSystem,
  visibleEntities,
} from './measure.js'
import type {ProbeCall} from './types.js'

const calls: Record<ProbeCall, (args: unknown) => unknown> = {
  samples: () => entitySamples(),
  entities: () => visibleEntities(),
  affordances: () => affordanceFailures(document.body),
  overflow: () => horizontalOverflow(),
  legends: () => legends(),
  selected: () => selectedEntities(),
  hovered: () => hoveredEntities(),
  settle: () => settle(),
  click: args => clickEntity(String(args)),
  clickBackground: () => clickBackground(),
  clipping: () => clippedContent(),
  identifiers: () => identifierFonts(),
  statusText: () => entityTexts(),
  contentTop: () => contentTop(),
  opening: args => opening(document.body, Array.isArray(args) ? (args as string[]) : []),
  focus: args => focusFailures(String(args)),
  selectControls: () => focusableSelectControls(),
  hoverPaint: () => hoverPaint(),
  ringNeutral: args => ringNeutral(String(args)),
  rings: args => ringFailures(args as {id: string; state: 'hover' | 'selected' | 'focus'}),
  ringFocus: args => ringFocusFailures(String(args)),
  styles: () => styleSystem(),
  stageSurface: () => stageSurface(),
  stageInsets: () => stageInsets(),
  viewport: () => ({width: innerWidth, height: innerHeight}),
  accents: () => nestedAccents(),
  statusHues: () => mutedStatuses(),
  dashes: () => unremovedDashes(),
  frames: () => [...coveredFrames(), ...claimedOverlays()],
  labels: () => offCentreLabels(),
  pixels: () => offPixelChildren(),
  lines: () => hiddenLines(),
  routes: () => linkRoutes(),
  craft: () => craft(),
}

addEventListener('message', event => {
  const data = event.data as {projectionsProbe?: unknown; type?: unknown} | null
  if (event.source !== parent || data?.projectionsProbe !== 0 || data.type !== 'connect' || !event.ports[0]) return
  const port = event.ports[0]
  const answer = async (request: {id: number; call: unknown; args?: unknown}) => {
    try {
      const call =
        typeof request.call === 'string' ? (calls as Partial<Record<string, (args: unknown) => unknown>>)[request.call] : undefined
      if (!call) throw new Error(`Unknown probe call ${String(request.call)}`)
      port.postMessage({id: request.id, result: await call(request.args)})
    } catch (error) {
      port.postMessage({id: request.id, error: error instanceof Error ? error.message : String(error)})
    }
  }
  port.addEventListener('message', ({data: request}: MessageEvent<{id: number; call: unknown; args?: unknown}>) => {
    void answer(request)
  })
  // Listening with addEventListener, unlike onmessage, needs the port started.
  port.start()
  port.postMessage({id: 0, result: 'connected'})
})
