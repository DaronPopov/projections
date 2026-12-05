// Where a schema that opens zoomed (at the text floor) starts when it isn't a diff: on its first tables.
import {contentStart} from '@githubnext/projections-renderer-kit'
import type {SchemaFrame} from './frame.js'

/**
 * The scroll offsets a view opens at, at `scale`, for `frame` drawn in content `width` by `height` (content units, the
 * canvas centred across it) after `padding` CSS px: the top row of its visible tables at the view's top left, no table
 * cut at the left edge (the kit's `contentStart`). Not the drawing's own top left, which can be all link lanes: a stacked
 * schema whose tables many foreign keys reach runs its links in a gutter left of the stack, wider than a phone's view.
 */
export function tablesStart(frame: SchemaFrame, width: number, height: number, padding: {x: number; y: number}) {
  const offset = Math.max(0, (width - frame.width) / 2)
  const boxes = frame.tables
    .filter(table => table.opacity > 0.01)
    .map(({box}) => ({x: offset + box.x, y: box.y, width: box.width, height: box.height}))
  return contentStart(boxes, {x: 0, y: 0, width, height}, padding)
}
