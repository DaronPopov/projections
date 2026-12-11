import {cardFooterHeight, cardHeight, cardTextMetrics, diffCardMetrics, layerGap, trackSpacing} from '@githubnext/projections-renderer-kit'
import {diCardWidth, diColumnGap, headerLift, textInset} from './constants.js'
export {pillGap} from './constants.js'

/*
 * Card geometry shared by the model's layouts and the cards that draw them,
 * and the shapes of diff mode's card text (laid out in `diff-text.ts`).
 */

/**
 * Card geometry, in card units: a kit graph card's (see the kit's `cardHeight` and `cardTextMetrics`), wider for
 * type names. `body` holds the registration, `footer` is the band under it reserved for change status, so a card
 * never resizes when status shows. `rowGap` is the kit's `layerGap` and two tracks more: room between rows for an
 * arrow's tail, two full turns and its arrowhead's lead-in, with up to three arrows' runs side by side (see the kit's
 * `trackSpacing`).
 */
export const diMetrics = {
  width: diCardWidth,
  height: cardHeight('service'),
  body: cardHeight('service') - cardFooterHeight,
  footer: cardFooterHeight,
  columnGap: diColumnGap,
  rowGap: layerGap + 2 * trackSpacing,
}

/** A transition card's height: a kit graph card's, which reserves its status footer only in a comparison. */
export function diCardHeight(comparing: boolean): number {
  return cardHeight('service', comparing)
}

export const halfWidth = diMetrics.width / 2
export const halfHeight = diMetrics.height / 2
/** Where text starts and ends, from the card's centre: after the lifetime mark (`lifetimeMark`, an icon), and the kit card's inset at the right. */
export const textX = -halfWidth + textInset
export const rightX = halfWidth - cardTextMetrics.inset
/** Baselines from the card's top: the kind line (the contract and the lifetime), then the implementation under it. */
export const kindBaseline = cardTextMetrics.firstBaseline
export const labelBaseline = cardTextMetrics.labelBaseline
/** Where the kind line's part of the card ends and the implementation's begins, from the card's top. */
export const headerHeight = kindBaseline + (labelBaseline - kindBaseline) / 2 - headerLift

/**
 * Approximate advance per character, in card units, of each card text style at the type scale's default size
 * (`font-size-xs`), so text stops before it reaches the text beside it: type names, keys and scope names are
 * identifiers, drawn in the monospace font; the lifetime and other words in sans.
 */
export const advance = {
  contract: cardTextMetrics.monoAdvance,
  implementation: cardTextMetrics.monoAdvance,
  lifetime: cardTextMetrics.proseAdvance,
  key: cardTextMetrics.monoAdvance,
}
export const textGap = cardTextMetrics.detailGap
/** The kind line of a card registered as its own type, in words. */
export const selfRegistered = 'Self-registered'

/** Height of one line of a diff card's text: the kit diff card's (`diffCardMetrics.line`). */
export const diLineHeight = diffCardMetrics.line
/** Width a line of text may use: the card's less its text inset on each side. */
export const lineRoom = rightX - textX
/** Approximate advance of human and monospace text at `font-size-xs`, in card units. */
export const sansAdvance = cardTextMetrics.proseAdvance
export const monoAdvance = cardTextMetrics.monoAdvance

/**
 * The registration's part of a card: the top right, holding the lifetime label `width` card units wide (and the gap
 * beside it), as tall as the kind line.
 */
export function registrationWidth(width: number): number {
  // Whole card units, so the part's edge falls on a pixel at whole zooms and its tint meets its neighbours' cleanly.
  return Math.ceil(width + cardTextMetrics.inset + textGap / 2)
}

/** A tone a span of diff card text takes: an old value struck through, the arrow, then the new value. */
export type DiTone = 'was' | 'arrow' | 'now'

/** A run of a line of a diff card's text: monospace when it is code, in its tone when it is part of a change. */
export interface DiSpan {
  text: string
  code: boolean
  tone?: DiTone | undefined
}

/** One line of a diff card's text; `y` is its baseline, in card units from the card's top. */
export interface DiTextLine {
  role: 'contract' | 'self' | 'implementation' | 'lifetime' | 'note' | 'facet'
  /** Where the line is anchored: at the text's start, or its end at the card's right inset. */
  anchor: 'start' | 'end'
  y: number
  spans: DiSpan[]
  /** Names the value this line is part of when it wraps onto more lines, the same on each of them (the SDK's `wrapAttribute`). */
  wrap?: string | undefined
}

export type DiFacetPart = 'key' | 'was' | 'arrow' | 'now'
export interface DiFacetPiece {
  part: DiFacetPart
  text: string
}
/** Part of a dependency on a change line: the dependency's index, and whether this piece starts it (with its sign). */
export interface DiDependencyPiece {
  index: number
  sign: boolean
  text: string
}

/** A box in card units from the card's top-left corner. */
export interface DiPartBox {
  x: number
  y: number
  width: number
  height: number
}

/** A diff card's text, laid out whole: long values wrap onto more lines and the card grows to hold them. */
export interface DiCardText {
  /** The card's height: its text, then the status footer. At least a transition card's. */
  height: number
  lines: DiTextLine[]
  /** Where the kind line's part ends and the implementation's begins, from the card's top. */
  split: number
  /** The registration's part of the card (the lifetime), in card units from its top-left corner. */
  registration: DiPartBox
  /** Where the lifetime mark ends, from the card's top: the last name line's baseline. */
  markBottom: number
  /** The lines listing the links the unit gained and lost: each line's baseline and pieces. */
  dependencies: {y: number; pieces: DiDependencyPiece[]}[]
}

export interface DiCardTextInput {
  contract?: string | undefined
  implementation: string
  /** The lifetime label in each revision; a changed one shows both. */
  lifetime: {before?: string | undefined; after: string; code: boolean}
  /** The implementation in Before, when it changed. */
  implementationBefore?: string | undefined
  note?: {text: string; prefix?: string | undefined; code: boolean} | undefined
  /** Other changed facets, each listed under the name: its name, then both values. */
  facets: readonly {key: string; before: string; after: string; identifier: boolean}[]
  dependencies: readonly {name: string}[]
}

/** A box in content units, by its top-left corner. */
export interface DiBox {
  x: number
  y: number
  width: number
  height: number
}
