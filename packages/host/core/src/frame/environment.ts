// What a frame sends about its environment, and the selection and hover a view that isn't selectable never passes.
import type {
  HostMessage,
  InitPayload,
  RendererCapabilities,
  RendererEnvironment,
  RendererMessage,
} from '@githubnext/projections-renderer-sdk/protocol'
import {selectMessage} from './replay.js'

/** The environment an init carries, to send again on its own. */
export function environmentOf(init: InitPayload): RendererEnvironment {
  const {theme, reducedMotion, locale, pane, selectable} = init
  return {theme, reducedMotion, locale, ...(pane ? {pane} : {}), ...(selectable === undefined ? {} : {selectable})}
}

const selecting = new Set<string>(['select', 'hover'])

/** Whether a message selects or hovers in a view where nothing can be selected: the frame passes it neither way. */
export function unselectable(init: InitPayload, message: HostMessage | RendererMessage): boolean {
  return init.selectable === false && selecting.has(message.type)
}

/**
 * A message as the frame sends it, or undefined when it isn't sent (`unselectable`). An init or environment says how
 * the frame is sized (it follows the renderer's height unless it fills its container) and whether the view is
 * selectable as the frame has it, so a new init after `setEnvironment` keeps what the frame enforces.
 */
export function outgoing(message: HostMessage, init: InitPayload, fill: boolean): HostMessage | undefined {
  if (unselectable(init, message)) return undefined
  if (message.type !== 'init' && message.type !== 'environment') return message
  const {selectable: _selectable, ...rest} = message
  return {...rest, sizing: fill ? 'fill' : 'content', ...(init.selectable === undefined ? {} : {selectable: init.selectable})}
}

/** What a frame holds of the host's selection and hover, and its renderer's capabilities (whether it takes hover). */
export interface HeldSelection {
  selection: string | null
  path: string | undefined
  hovered: string | null
  capabilities: RendererCapabilities | undefined
}

/** The environment a frame keeps for later inits: one without `selectable` keeps the view selectable through them. */
export function keptEnvironment(environment: RendererEnvironment): RendererEnvironment {
  return {...environment, selectable: environment.selectable !== false}
}

/**
 * The selection and hover a change of `selectable` sends, past the frame's gate: cleared as the view stops being
 * selectable, so nothing stays marked, and what the host holds replayed as it becomes selectable again.
 */
export function selectableChange(was: InitPayload, now: InitPayload, held: HeldSelection): HostMessage[] {
  const on = now.selectable !== false
  if ((was.selectable !== false) === on) return []
  const hover: HostMessage[] = held.capabilities?.hover ? [{type: 'hover', id: on ? held.hovered : null}] : []
  return [selectMessage(on ? held.selection : null, on ? held.path : undefined), ...hover]
}
