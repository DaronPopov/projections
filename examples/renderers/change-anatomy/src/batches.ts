// The batches a change falls into, from the change-anatomy comparator's classification (metadata.changeAnatomy) and
// the comparison's rows. Pure: no React, so its rules are tested in Node.
import type {Entity} from '@githubnext/projections-sdk/schemas'

/** What the comparator decided a change is. */
export type Category = 'body' | 'signature' | 'added' | 'removed' | 'renamed' | 'moved' | 'renamed-moved'

/** A change's classification: its category, the renames it follows (`old → new`) and whether it is the renamed declaration itself. */
export interface Classification {
  category: Category
  renames: string[]
  site: 'declaration' | 'references'
}

/** One declaration in a batch: its row's ID and both of its versions (one, for an addition or a removal). */
export interface Site {
  id: string
  before: Entity | undefined
  after: Entity | undefined
  classification: Classification
}

/** Sites that share one rename (`ServerContext → ViteDevServer`) or one move between files. */
export interface Cluster {
  key: string
  from: string
  to: string
  sites: Site[]
}

/** A batch: the sites of one category, and for a batch a reviewer skims, their clusters. */
export interface Batch {
  category: Category
  sites: Site[]
  clusters: Cluster[]
}

/** The rows the batches read: the kit's comparison model rows, narrowed to what is used here. */
export interface Row {
  id: string
  before?: Entity | undefined
  after?: Entity | undefined
}

/** The order batches are shown in: what a reviewer reads first, then what they skim. */
export const batchOrder: readonly Category[] = ['body', 'added', 'removed', 'signature', 'renamed', 'moved', 'renamed-moved']

/** Each batch's title and the noun its count reads with. */
export const batchWords: Record<Category, {title: string; singular: string; plural: string}> = {
  body: {title: 'Real edits', singular: 'real edit', plural: 'real edits'},
  added: {title: 'Added', singular: 'addition', plural: 'additions'},
  removed: {title: 'Removed', singular: 'removal', plural: 'removals'},
  signature: {title: 'Signature only', singular: 'signature change', plural: 'signature changes'},
  renamed: {title: 'Renames', singular: 'rename', plural: 'renames'},
  moved: {title: 'Moves', singular: 'move', plural: 'moves'},
  'renamed-moved': {title: 'Renamed and moved', singular: 'rename and move', plural: 'renames and moves'},
}

const categories: ReadonlySet<string> = new Set(batchOrder)
const isCategory = (value: unknown): value is Category => typeof value === 'string' && categories.has(value)
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The comparator's classifications by change ID, or undefined when the comparison wasn't made by it. */
export function classificationsOf(metadata: unknown): Map<string, Classification> | undefined {
  const anatomy = isRecord(metadata) ? metadata.changeAnatomy : undefined
  if (!isRecord(anatomy) || !isRecord(anatomy.changes)) return undefined
  const found = new Map<string, Classification>()
  for (const [id, value] of Object.entries(anatomy.changes)) {
    if (!isRecord(value) || !isCategory(value.category)) continue
    const renames = Array.isArray(value.renames) ? value.renames.filter((item): item is string => typeof item === 'string') : []
    found.set(id, {category: value.category, renames, site: value.site === 'declaration' ? 'declaration' : 'references'})
  }
  return found
}

/** How many declarations the comparator found unchanged, folded away. */
export function unchangedOf(metadata: unknown): number | undefined {
  const anatomy = isRecord(metadata) ? metadata.changeAnatomy : undefined
  return isRecord(anatomy) && typeof anatomy.unchanged === 'number' ? anatomy.unchanged : undefined
}

const fileOf = (entity: Entity | undefined) => (typeof entity?.data?.file === 'string' ? entity.data.file : '')
/** Orders strings by UTF-16 code units, as IDs are ordered everywhere in the protocol. */
function compare(a: string, b: string): number {
  if (a < b) return -1
  if (a > b) return 1
  return 0
}

/** The rename separator the comparator writes between a name and its new name. */
const ARROW = ' → '

/**
 * A skim batch's clusters. Renames cluster by each `old → new` they follow, so a rename shared by many sites is one
 * line (a site following two renames is in both); moves and renamed moves cluster by the pair of files. Most sites
 * first, then by key.
 */
function clustersOf(category: Category, sites: readonly Site[]): Cluster[] {
  const clusters = new Map<string, Cluster>()
  const add = (from: string, to: string, site: Site) => {
    const key = `${from}${ARROW}${to}`
    const cluster = clusters.get(key) ?? {key, from, to, sites: []}
    cluster.sites.push(site)
    clusters.set(key, cluster)
  }
  for (const site of sites) {
    if (category === 'renamed') {
      for (const rename of site.classification.renames) {
        const [from = rename, to = ''] = rename.split(ARROW)
        add(from, to, site)
      }
    } else add(fileOf(site.before), fileOf(site.after), site)
  }
  return [...clusters.values()].toSorted((a, b) => b.sites.length - a.sites.length || compare(a.key, b.key))
}

/** Clusters are drawn for the batches a reviewer skims. */
const clustered = new Set<Category>(['renamed', 'moved', 'renamed-moved'])

/** The change's batches, in `batchOrder`, leaving out empty ones. Sites in each batch are in ID order. */
export function batchesOf(rows: readonly Row[], classifications: ReadonlyMap<string, Classification>): Batch[] {
  const sites = new Map<Category, Site[]>()
  for (const row of rows) {
    const classification = classifications.get(row.id)
    if (!classification) continue
    const list = sites.get(classification.category) ?? []
    list.push({id: row.id, before: row.before, after: row.after, classification})
    sites.set(classification.category, list)
  }
  return batchOrder.flatMap(category => {
    const list = (sites.get(category) ?? []).toSorted((a, b) => compare(a.id, b.id))
    if (!list.length) return []
    return [{category, sites: list, clusters: clustered.has(category) ? clustersOf(category, list) : []}]
  })
}
