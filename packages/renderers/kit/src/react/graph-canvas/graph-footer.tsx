// The graph's footer strip: the focused item's label or caption, and the menu of shared dependencies.
import type {TransitionEdge, TransitionNode} from '../../graph-transition.js'
import {displayed} from './cards.js'

/**
 * The footer strip takes a row when it has something to say: the focused item's label or the shared dependencies.
 * A renderer that can focus items (it passes GraphCanvas `focus`, if only as `undefined`) has the strip from the start,
 * so focusing never changes the drawing's room and its fit. Until something is focused, the strip is blank and paints
 * nothing (`data-blank`): the stage shows through it. Otherwise its status stays mounted, visually hidden, so a new
 * focus is still announced.
 */
export function GraphFooter(props: {
  caption: string
  /** Keep the strip while there is nothing to say. */
  reserved: boolean
  shared: readonly TransitionEdge[]
  nodeById: ReadonlyMap<string, TransitionNode>
  sharedOpen: boolean
  setSharedOpen: (open: boolean | ((open: boolean) => boolean)) => void
  onSelect: (id: string) => void
}) {
  const {caption, reserved, shared, nodeById, sharedOpen, setSharedOpen, onSelect} = props
  return (
    <div
      className={reserved || caption || shared.length > 0 ? 'graph-footer' : 'sr-only'}
      {...(!caption && shared.length === 0 ? {'data-blank': ''} : {})}
    >
      <span role="status" {...(caption ? {title: caption} : {})}>
        {caption}
      </span>
      {shared.length > 0 && (
        <div className="shared-routes">
          <button type="button" aria-expanded={sharedOpen} onClick={() => setSharedOpen(open => !open)}>
            <span className="pk-label">Inspect {shared.length} shared dependencies</span>
          </button>
          {sharedOpen && (
            <ul className="shared-routes-list" aria-label="Shared dependencies">
              {shared.map(edge => (
                <li key={edge.key}>
                  <button
                    type="button"
                    onClick={() => {
                      setSharedOpen(false)
                      onSelect(edge.id)
                    }}
                  >
                    <span className="pk-label">
                      {displayed(nodeById.get(edge.fromId)!).label} → {displayed(nodeById.get(edge.toId)!).label}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
