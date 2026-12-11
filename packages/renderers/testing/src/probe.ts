/*
 * The check probe. The Inspector's fixtures mode injects this script into
 * every renderer document it serves, so the checks can measure what the
 * renderer painted. The host connects with `{projectionsProbe: 0, type:
 * 'connect'}` and a transferred MessagePort; requests and replies travel only
 * on that port, never on the window the renderer protocol uses. A host that
 * connects with `layouts: true` also keeps the layouts the renderer shares
 * (`SharedLayouts`), so a check run lays out each picture once.
 */
import {
  affordanceFailures,
  nestedAccents,
  unremovedDashes,
  offCentreLabels,
  offPixelChildren,
  paneMarks,
  wordBreaks,
  kindLineCuts,
  subjectIconPlacements,
  changedValues,
  labelLines,
  textCuts,
  hiddenLines,
  clickBackground,
  clickEntity,
  clippedContent,
  coveredText,
  contentTop,
  focusFailures,
  focusableSelectControls,
  growingShifts,
  hoverPaint,
  entityTexts,
  identifierFonts,
  linkRoutes,
  uncheckedSurfaces,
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
  flushText,
  claimedOverlays,
  settle,
  stageInsets,
  statusRoom,
  cardInsets,
  stageFrame,
  revealTarget,
  scrollToEnd,
  revealed,
  headerCounts,
  stageSurface,
  styleSystem,
  visibleEntities,
} from './measure.js'
import type {ProbeCall, ProbeLayoutAnswer, ProbeLayoutRequest, SharedLayouts} from './types.js'

const calls: Record<ProbeCall, (args: unknown) => unknown> = {
  samples: () => entitySamples(),
  entities: () => visibleEntities(),
  selectable: () => visibleEntities(document.body, true),
  affordances: () => affordanceFailures(document.body),
  overflow: () => horizontalOverflow(),
  legends: () => legends(),
  selected: () => selectedEntities(),
  hovered: () => hoveredEntities(),
  settle: () => settle(),
  click: args => clickEntity(String(args)),
  clickBackground: () => clickBackground(),
  clipping: () => clippedContent(),
  covered: () => coveredText(),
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
  statusRoom: () => statusRoom(),
  cardInsets: () => cardInsets(),
  stageFrame: () => stageFrame(),
  revealTarget: () => revealTarget(),
  scrollToEnd: () => scrollToEnd(),
  revealed: args => revealed(String(args)),
  headerCounts: () => headerCounts(),
  viewport: () => ({width: innerWidth, height: innerHeight}),
  accents: () => nestedAccents(),
  dashes: () => unremovedDashes(),
  frames: () => [...coveredFrames(), ...claimedOverlays()],
  insets: () => flushText(),
  labels: () => offCentreLabels(),
  pixels: () => offPixelChildren(),
  lines: () => hiddenLines(),
  routes: () => linkRoutes(),
  surfaces: () => uncheckedSurfaces(),
  craft: () => craft(),
  growth: () => growingShifts(),
  paneMarks: () => paneMarks(),
  textBreaks: () => wordBreaks(),
  kindLines: () => kindLineCuts(),
  subjectIcons: () => subjectIconPlacements(),
  changedValues: args => changedValues(Array.isArray(args) ? args.filter((id): id is string => typeof id === 'string') : []),
  labelLines: () => labelLines(),
  textCuts: () => textCuts(),
}

declare global {
  var projectionsLayouts: SharedLayouts | undefined
}

/** Asks the host for the layouts it keeps, over the probe's port, and answers `get`s with what it sends back. */
function shareLayouts(port: MessagePort): (answer: ProbeLayoutAnswer) => void {
  const waiting = new Map<number, (value: unknown) => void>()
  let next = 1
  const send = (request: ProbeLayoutRequest) => port.postMessage(request)
  const layouts: SharedLayouts = {
    get: key =>
      new Promise(resolve => {
        const id = next++
        waiting.set(id, resolve)
        send({layouts: 'get', id, key})
      }),
    set: (key, value) => {
      try {
        send({layouts: 'set', key, value})
      } catch {
        // A layout that can't be copied is not shared; the renderer still has it.
      }
    },
  }
  globalThis.projectionsLayouts = layouts
  return answer => {
    waiting.get(answer.id)?.(answer.value)
    waiting.delete(answer.id)
  }
}

addEventListener('message', event => {
  const data = event.data as {projectionsProbe?: unknown; type?: unknown; layouts?: unknown} | null
  if (event.source !== parent || data?.projectionsProbe !== 0 || data.type !== 'connect' || !event.ports[0]) return
  const port = event.ports[0]
  const answered = data.layouts === true ? shareLayouts(port) : undefined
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
  port.addEventListener('message', ({data: request}: MessageEvent<{id: number; call: unknown; args?: unknown} | ProbeLayoutAnswer>) => {
    if ('layouts' in request) answered?.(request)
    else void answer(request)
  })
  // Listening with addEventListener, unlike onmessage, needs the port started.
  port.start()
  port.postMessage({id: 0, result: 'connected'})
})
