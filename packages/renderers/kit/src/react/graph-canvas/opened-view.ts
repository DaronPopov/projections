// What a graph opened on one item shows: the cards wholly in its view and the relationships between them, so a picture
// never draws a line whose ends it cuts off.
import {useLayoutEffect, useState, type RefObject} from 'react'
import type {GraphFrame, TransitionEdge, TransitionNode} from '../../graph-transition.js'
import type {ContentBox} from '../../zoom.js'
import type {Bounds} from './framing.js'
import {shownCardSlackPx} from '../../constants.js'

/**
 * The part of the drawing `scroller` shows, in content units, while `opened` (a view opened on one item that the person
 * hasn't zoomed or panned); undefined otherwise. Measured from the drawing's own box (the scroller's SVG, after its
 * padding), whenever it scrolls, resizes or is drawn at another scale.
 */
export function useOpenedView(
  scroller: RefObject<HTMLElement | null>,
  opened: boolean,
  bounds: Bounds,
  scale: number,
): ContentBox | undefined {
  const [view, setView] = useState<ContentBox>()
  useLayoutEffect(() => {
    const element = scroller.current
    if (!opened || !element || !scale) return undefined
    const measure = () => {
      const drawing = element.querySelector(':scope > svg')
      if (!drawing) return
      const box = element.getBoundingClientRect()
      const drawn = drawing.getBoundingClientRect()
      const style = getComputedStyle(drawing)
      const left = drawn.left + Number.parseFloat(style.paddingLeft || '0') + Number.parseFloat(style.borderLeftWidth || '0')
      const top = drawn.top + Number.parseFloat(style.paddingTop || '0') + Number.parseFloat(style.borderTopWidth || '0')
      const next = {
        x: bounds.minX + (box.left + element.clientLeft - left) / scale,
        y: bounds.minY + (box.top + element.clientTop - top) / scale,
        width: element.clientWidth / scale,
        height: element.clientHeight / scale,
      }
      setView(current => (current && sameBox(current, next) ? current : next))
    }
    measure()
    element.addEventListener('scroll', measure, {passive: true})
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => {
      element.removeEventListener('scroll', measure)
      observer.disconnect()
    }
  }, [scroller, opened, bounds, scale])
  return opened ? view : undefined
}

/** What a view opened on one item draws of a frame (see `shownIn`). */
export interface Shown {
  /** The frame's cards and boundaries it draws. */
  nodes: TransitionNode[]
  /** The relationships it draws: those whose two ends it draws. */
  edges: TransitionEdge[]
  /** The junctions it draws: those on a relationship it draws. */
  junctions: GraphFrame['junctions']
}

/**
 * The rule for what a view opened on one item (`view`, content units, drawn at `scale`) draws of a frame: every card
 * wholly in view (within a stroke's width, `shownCardSlackPx`), and the item's own card (`item`) wherever it is; every
 * boundary any of whose box is in view; and only the relationships whose two ends it draws, with the junctions on
 * them. A card the view cuts off isn't drawn, nor a relationship to it: a line whose other end can't be seen is just a
 * line. Without a view, everything.
 */
export function shownIn(
  frame: {nodes: readonly TransitionNode[]; edges: readonly TransitionEdge[]; junctions: GraphFrame['junctions']},
  view: ContentBox | undefined,
  scale: number,
  item: string | undefined,
): Shown {
  if (!view || !scale) return {nodes: [...frame.nodes], edges: [...frame.edges], junctions: frame.junctions}
  const slack = shownCardSlackPx / scale
  const right = view.x + view.width,
    bottom = view.y + view.height
  const shows = (node: TransitionNode) => {
    const [left, top] = [node.x - node.width / 2, node.y - node.height / 2]
    const [end, foot] = [node.x + node.width / 2, node.y + node.height / 2]
    if (node.group) return left < right && end > view.x && top < bottom && foot > view.y
    return node.id === item || (left >= view.x - slack && end <= right + slack && top >= view.y - slack && foot <= bottom + slack)
  }
  const nodes = frame.nodes.filter(shows)
  const ids = new Set(nodes.map(node => node.id))
  const edges = frame.edges.filter(edge => edge.containment || (ids.has(edge.fromId) && ids.has(edge.toId)))
  const on = (point: {x: number; y: number}) =>
    edges.some(edge => !edge.containment && edge.points.some(other => Math.hypot(other.x - point.x, other.y - point.y) < 1))
  return {nodes, edges, junctions: frame.junctions.filter(on)}
}

/** Whether two views are the same to the content unit (so a measure that moves less draws nothing again). */
function sameBox(a: ContentBox, b: ContentBox) {
  return (['x', 'y', 'width', 'height'] as const).every(key => Math.round(a[key]) === Math.round(b[key]))
}
