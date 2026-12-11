// What a Group puts under its header band, including any bare prose that needs a padded body.
import {Children, cloneElement, Fragment, isValidElement, type ReactElement, type ReactNode} from 'react'
import {DataTable} from './data-table.js'
import {Fold} from './fold.js'

const isFragment = (node: ReactNode): node is ReactElement<{children?: ReactNode}> => isValidElement(node) && node.type === Fragment

/** A fragment's children re-keyed under its own key, so keys from different fragments never collide once flattened. */
const underKey = (prefix: string, node: ReactNode) =>
  isValidElement(node) ? cloneElement(node, {key: `${prefix}/${String(node.key)}`}) : node

const flatChildren = (children: ReactNode): ReactNode[] =>
  Children.toArray(children).flatMap(child =>
    isFragment(child) ? flatChildren(child.props.children).map(node => underKey(String(child.key), node)) : [child],
  )

const isText = (node: ReactNode) => (typeof node === 'string' || typeof node === 'number') && String(node).trim() !== ''

/**
 * Whether a node is or holds a band that runs edge to edge (a kit table or fold), however composed (in a `Stack`, an
 * element of the renderer's own): what it lays out is its own, so a caption beside it never moves it. A component that
 * draws a table only when it renders can't be seen here; set the caption beside it in a block of its own (`<p>`).
 */
const holdsEdgeBand = (node: unknown): node is ReactElement =>
  Array.isArray(node)
    ? node.some(holdsEdgeBand)
    : isValidElement<{children?: unknown}>(node) && (node.type === DataTable || node.type === Fold || holdsEdgeBand(node.props.children))

/** The class a group whose body is the renderer's own rows, run edge to edge (`flush`), adds to its own. */
export const flushClass = (flush: boolean) => (flush ? 'pk-group-flush' : undefined)

/** Give bare prose a padded body without moving tables and folds away from the group's edges. */
export function GroupBody({padded, flush, children}: {padded: boolean; flush: boolean; children: ReactNode}) {
  if (padded) return <div className="pk-group-body">{children}</div>
  if (flush) return <>{children}</>
  // Every other path sets the same flat, keyed nodes side by side, so a caption coming or going never remounts a table.
  const nodes = flatChildren(children)
  if (!nodes.some(isText)) return <>{nodes}</>
  if (!nodes.some(holdsEdgeBand)) return <div className="pk-group-body">{children}</div>

  // A band keeps its own key and place; a run with prose is keyed by the band it comes before, or as the tail, and a
  // run without any is set as it is.
  const parts: ReactNode[] = []
  let run: ReactNode[] = []
  const closeRun = (key: string) => {
    if (!run.some(isText)) parts.push(...run)
    else {
      parts.push(
        <div key={key} className="pk-group-body">
          {run}
        </div>,
      )
    }
    run = []
  }
  for (const node of nodes) {
    if (holdsEdgeBand(node)) {
      closeRun(`before:${String(node.key)}`)
      parts.push(node)
    } else {
      run.push(node)
    }
  }
  closeRun('tail')
  return <>{parts}</>
}
