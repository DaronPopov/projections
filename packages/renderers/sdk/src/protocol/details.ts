// PROTOTYPE (entity details as progressive disclosure): a declarative details document a renderer supplies for an
// item, which the host draws on its own details surface (popover, bottom sheet or pinned panel). Text is protocol
// prose: backticks mark inline code. Nothing here is HTML or a component.
import {record} from './validation.js'

/** How a part of the document changed; left out, it is unchanged (or the comparison doesn't say). */
export type DetailsChange = 'added' | 'removed' | 'modified'

/** One label and value of a `facts` block: the value's previous text in `was` when it changed. */
export interface DetailsFact {
  label: string
  value?: string
  was?: string
  change?: DetailsChange
  /** Draws the value in the code font. */
  code?: boolean
  /** A muted note after the value. */
  note?: string
  /** Marks the row as a problem or a confirmation. */
  tone?: 'warning' | 'success'
}

/** One field of a `shape`: its type, nested shapes for the types it names, and its change. */
export interface DetailsField {
  name: string
  type: string
  optional?: boolean
  change?: DetailsChange
  /** A modified field's previous type. */
  was?: string
  note?: string
  /** The named type's own shape, behind a disclosure beneath the field. */
  shape?: DetailsShape
  /** Opens the disclosure at first. */
  open?: boolean
}

/** A type's shape: fields, union cases (each with fields) or enum values. */
export interface DetailsShape {
  name: string
  /** `record`, `union`, `enum`, `alias`… as the domain words it. */
  form?: string
  fields?: DetailsField[]
  cases?: {name: string; change?: DetailsChange; fields?: DetailsField[]}[]
  values?: {value: string; change?: DetailsChange}[]
  note?: string
}

/** The document's blocks: the kit's vocabulary (Facts, ValueList, shapes, code, notes), with headed sections. */
export type DetailsBlock =
  | {kind: 'facts'; label?: string; items: DetailsFact[]}
  | {kind: 'values'; label: string; code?: boolean; items: {value: string; change?: DetailsChange; was?: string}[]}
  | {kind: 'shape'; label: string; type: string; change?: DetailsChange; was?: string; shape?: DetailsShape}
  | {kind: 'code'; text: string; language?: string}
  | {kind: 'note'; text: string; tone?: 'neutral' | 'warning' | 'success'}
  | {kind: 'section'; title: string; blocks: DetailsBlock[]}

/** What a renderer says about one item, drawn by the host. */
export interface DetailsDocument {
  /** One line under the title. */
  summary?: string
  blocks: DetailsBlock[]
}

const maxDepth = 48
const maxNodes = 8000

/**
 * Validates a details document loosely for the prototype: the right kinds, strings where text goes, bounded depth and
 * size. Returns `undefined` for anything else.
 */
export function parseDetailsDocument(value: unknown): DetailsDocument | undefined {
  let nodes = 0
  const walk = (node: unknown, depth: number): boolean => {
    if (++nodes > maxNodes || depth > maxDepth) return false
    if (Array.isArray(node)) return node.every(item => walk(item, depth + 1))
    if (record(node)) return Object.values(node).every(item => walk(item, depth + 1))
    return typeof node === 'string' || typeof node === 'boolean' || node === undefined
  }
  if (!record(value) || !Array.isArray(value.blocks) || !walk(value, 0)) return undefined
  // Checked loosely above: the prototype's host draws only the kinds it knows.
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion
  return value as unknown as DetailsDocument
}
