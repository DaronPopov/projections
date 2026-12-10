// The renderer kit's sizes and limits (docs/maintainers/linting.md#rules-of-our-own).

/**
 * Most entities a graph opened on one item (`RendererFocus.id`) lays out: the item and those nearest it (`graphCap`).
 * About what an image's frame holds at a readable size, a few layers of a few cards each, with room for the view to
 * centre on the item; a picture of more would draw the item's neighbours too small to read or cut most of them off.
 */
export const focusedEntityLimit = 40

/**
 * How far, in CSS px, a card may run past the edge of a view opened on one item and still count as shown: the width of
 * a stroke or a ring, not a card cut short.
 */
export const shownCardSlackPx = 4
