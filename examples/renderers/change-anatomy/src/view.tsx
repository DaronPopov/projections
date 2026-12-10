// Change anatomy's view: a change's declarations in batches, real edits first and renames and moves, which a reviewer
// skims, folded into one line per rename or per pair of files. The host's summary bar counts the batches (`facts`).
import {useMemo, useState, type CSSProperties, type ReactNode} from 'react'
import {entityAliasesAttribute} from '@githubnext/projections-sdk/renderer'
import {
  Code,
  ContentView,
  EmptyDomain,
  Group,
  Inline,
  Stack,
  Text,
  ValueChange,
  type RendererProps,
  type ViewOptions,
} from '@githubnext/projections-sdk/kit/react'
import type {SummaryFactItem} from '@githubnext/projections-sdk/kit'
import type {Entity} from '@githubnext/projections-sdk/schemas'
import {batchesOf, batchWords, classificationsOf, unchangedOf, type Batch, type Category, type Cluster, type Site} from './batches.js'
import {BATCH_GAP, DIFF_SHOWN_LINES, OPEN_CLUSTER_SITES, RENAMES_GAP} from './constants.js'
import {hunks, lineDiff, type DiffPart} from './diff.js'
import './styles.css'

const metadataOf = (props: Pick<RendererProps, 'init'>) => (props.init.mode === 'comparison' ? props.init.comparison.metadata : undefined)

/** The summary bar's batch counts, `38 renames · 12 moves · 4 signature changes · 3 real edits`, each filtering to its changes. */
function batchFacts({init, model}: Parameters<NonNullable<ViewOptions['facts']>>[0]): SummaryFactItem[] {
  const classifications = classificationsOf(init.mode === 'comparison' ? init.comparison.metadata : undefined)
  if (!classifications) return []
  const metadata = init.mode === 'comparison' ? init.comparison.metadata : undefined
  const facts: SummaryFactItem[] = batchesOf(model.entities, classifications).map(batch => ({
    type: 'fact',
    id: batch.category,
    count: batch.sites.length,
    noun: {singular: batchWords[batch.category].singular, plural: batchWords[batch.category].plural},
    ids: batch.sites.map(site => site.id),
  }))
  const unchanged = unchangedOf(metadata)
  if (unchanged !== undefined && unchanged > 0) {
    facts.push({
      type: 'fact',
      id: 'unchanged',
      count: unchanged,
      noun: {singular: 'unchanged, folded away', plural: 'unchanged, folded away'},
    })
  }
  return facts
}

export const options: ViewOptions = {
  nouns: {
    function: {singular: 'function', plural: 'functions'},
    arrow: {singular: 'function constant', plural: 'function constants'},
    method: {singular: 'method', plural: 'methods'},
    class: {singular: 'class', plural: 'classes'},
  },
  facts: batchFacts,
}

/** Where a declaration is: its file and line, from its evidence. */
function whereOf(entity: Entity | undefined): {file: string; line: number | undefined} {
  const evidence = entity?.evidence?.[0]
  const file = typeof entity?.data?.file === 'string' ? entity.data.file : (evidence?.source ?? '')
  return {file, line: evidence?.location?.line}
}

const signatureOf = (entity: Entity | undefined) => (typeof entity?.data?.signature === 'string' ? entity.data.signature : '')
const fileOf = (entity: Entity | undefined) => (typeof entity?.data?.file === 'string' ? entity.data.file : '')
const textOf = (entity: Entity) => (typeof entity.data?.text === 'string' ? entity.data.text : '')

/** Each category's status in words, which every changed row states, not only by its hue. */
const statusWords: Record<Category, string> = {
  body: 'Modified',
  signature: 'Modified signature',
  added: 'Added',
  removed: 'Removed',
  renamed: 'Renamed',
  moved: 'Moved',
  'renamed-moved': 'Renamed and moved',
}

/**
 * The kit change region a site's row is marked with, by what the comparator found rather than by status alone: a real
 * or signature edit is modified, a rename or a move (whose status is modified too, its name or file having changed) is
 * the kit's renamed hue, so the eye can tell what to read from what to skim.
 */
const regionOf: Record<Category, 'added' | 'removed' | 'modified' | 'renamed'> = {
  body: 'modified',
  signature: 'modified',
  added: 'added',
  removed: 'removed',
  renamed: 'renamed',
  moved: 'renamed',
  'renamed-moved': 'renamed',
}

/** A button that opens a declaration's file at its line, in the host. */
function SiteLink({entity, onOpen}: {entity: Entity | undefined; onOpen: RendererProps['onOpen']}) {
  const {file, line} = whereOf(entity)
  if (!file) return null
  return (
    <button
      type="button"
      className="anatomy-link"
      onClick={() => {
        onOpen(file, line)
      }}
      title={`Open ${file}`}
    >
      <Code>{line === undefined ? file : `${file}:${line}`}</Code>
    </button>
  )
}

interface SiteProps {
  site: Site
  props: RendererProps
}

/** One declaration: its status, its name (old and new, when renamed), where it is, and what changed in it. */
function SiteRow({site, props}: SiteProps) {
  const {before, after, classification} = site
  const shown = after ?? before
  const renamed = before && after && before.label !== after.label
  const moved = before && after && fileOf(before) !== fileOf(after)
  const signatureChanged = before && after && signatureOf(before) !== signatureOf(after)
  const renames = classification.category === 'renamed' ? classification.renames : []
  // A row holding its diff's own change colors stays neutral itself, as the kit's regions do.
  const holdsDiff = classification.category === 'body' && Boolean(before && after)
  // A diff is one static frame: its marks take the host's highlighting, 0 when the host turns highlighting off.
  const emphasisStyle: CSSProperties = Object.fromEntries([['--emphasis', props.highlighting]])
  return (
    <li
      className={`anatomy-site pk-region${props.selectedId === site.id ? ' selected' : ''}`}
      data-entity-id={site.id}
      data-category={classification.category}
      data-change={holdsDiff ? undefined : regionOf[classification.category]}
      style={emphasisStyle}
    >
      <Inline gap={2}>
        <Text size="xs" weight="semibold">
          {statusOf(site)}
        </Text>
        <button
          type="button"
          className="anatomy-name pk-label"
          onClick={() => {
            props.onSelect(site.id)
          }}
        >
          {renamed ? (
            <ValueChange layout="inline" font="code" variant="text" before={before.label} after={after.label} />
          ) : (
            <Code>{shown?.label ?? site.id}</Code>
          )}
        </button>
        <Text tone="muted" size="xs">
          {shown?.kind}
        </Text>
        <SiteLink entity={shown} onOpen={props.onOpen} />
      </Inline>
      {moved ? (
        <ValueChange layout="inline" font="code" variant="text" limit={false} before={fileOf(before)} after={fileOf(after)} />
      ) : null}
      {!signatureChanged && (classification.category === 'added' || classification.category === 'removed') && signatureOf(shown) ? (
        <Code>{signatureOf(shown)}</Code>
      ) : null}
      {signatureChanged ? (
        <ValueChange layout="stacked" font="code" variant="text" limit={false} before={signatureOf(before)} after={signatureOf(after)} />
      ) : null}
      {renames.length ? (
        <Inline gap={RENAMES_GAP}>
          {renames.map(rename => {
            const [from, to] = rename.split(' → ')
            return <ValueChange key={rename} layout="inline" font="code" variant="text" before={from} after={to} />
          })}
        </Inline>
      ) : null}
      {holdsDiff && before && after ? <CodeDiff before={textOf(before)} after={textOf(after)} /> : null}
    </li>
  )
}

/** A real edit's code, its changed lines marked as deleted and inserted, with the unchanged runs between them folded. */
function CodeDiff({before, after}: {before: string; after: string}) {
  const [whole, setWhole] = useState(false)
  const parts = useMemo(() => {
    const lines = lineDiff(before, after)
    return lines ? hunks(lines) : undefined
  }, [before, after])
  if (!parts) {
    return (
      <Text tone="muted" size="xs">
        Too large to diff here; open the file.
      </Text>
    )
  }
  const shown = whole ? parts : parts.slice(0, DIFF_SHOWN_LINES)
  const hidden = parts.length - shown.length
  return (
    <div>
      <pre className="anatomy-diff">
        {shown.map(part => (
          <DiffPartLine key={part.at} part={part} />
        ))}
      </pre>
      {hidden > 0 ? (
        <button
          type="button"
          className="anatomy-batch-toggle"
          onClick={() => {
            setWhole(true)
          }}
        >
          {`Show ${hidden} more ${hidden === 1 ? 'line' : 'lines'}`}
        </button>
      ) : null}
    </div>
  )
}

/** One line of a real edit's diff, or a fold of the unchanged lines between changes. */
function DiffPartLine({part}: {part: DiffPart}) {
  if (part.kind === 'gap') {
    return <span className="anatomy-diff-gap pk-label">{`⋯ ${part.count} unchanged ${part.count === 1 ? 'line' : 'lines'}`}</span>
  }
  if (part.kind === 'deleted') {
    return <del className="pk-label">{part.text}</del>
  }
  if (part.kind === 'inserted') {
    return <ins className="pk-label">{part.text}</ins>
  }
  return <span className="pk-label">{part.text}</span>
}

/** A site's status in words, which every changed row states, not only by its hue. */
function statusOf(site: Site): string {
  const {category, site: role} = site.classification
  if (category === 'renamed' && role === 'references') return 'Renamed names'
  return statusWords[category]
}

/** What a cluster counts: the sites that follow a rename, or the declarations that moved between two files. */
function clusterNoun(category: Category, count: number): string {
  if (category === 'renamed') return count === 1 ? 'site' : 'sites'
  return count === 1 ? 'declaration' : 'declarations'
}

/** A cluster: one line for a rename or a move many sites share, which opens to list them. */
function ClusterRow({cluster, category, props}: {cluster: Cluster; category: Category; props: RendererProps}) {
  const [open, setOpen] = useState(cluster.sites.length <= OPEN_CLUSTER_SITES)
  const [first, ...rest] = cluster.sites
  const noun = clusterNoun(category, cluster.sites.length)
  return (
    <li
      className="anatomy-cluster"
      {...(open || !first ? {} : {'data-entity-id': first.id, [entityAliasesAttribute]: JSON.stringify(rest.map(site => site.id))})}
    >
      <button
        type="button"
        className="anatomy-cluster-toggle"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open)
        }}
      >
        <span className="anatomy-chevron" aria-hidden="true">
          {open ? '▾' : '▸'}
        </span>
        <ValueChange layout="inline" font="code" variant="text" limit={false} before={cluster.from} after={cluster.to} />
        <Text tone="muted" size="xs">
          {`${cluster.sites.length} ${noun}`}
        </Text>
      </button>
      {open ? (
        <ul className="anatomy-sites">
          {cluster.sites.map(site => (
            <SiteRow key={site.id} site={site} props={props} />
          ))}
        </ul>
      ) : null}
    </li>
  )
}

/** One batch, as a group whose header folds it; a folded batch is one line that presents its changes. */
function BatchGroup({batch, props}: {batch: Batch; props: RendererProps}) {
  const [open, setOpen] = useState(true)
  const words = batchWords[batch.category]
  const count = `${batch.sites.length} ${batch.sites.length === 1 ? words.singular : words.plural}`
  const [first, ...rest] = batch.sites
  const toggle = (
    <button
      type="button"
      className="anatomy-batch-toggle"
      aria-expanded={open}
      onClick={() => {
        setOpen(!open)
      }}
    >
      {open ? 'Fold' : 'Open'}
    </button>
  )
  let body: ReactNode
  if (!open) {
    body = (
      <p className="anatomy-folded" data-entity-id={first?.id} {...{[entityAliasesAttribute]: JSON.stringify(rest.map(site => site.id))}}>
        <Text tone="muted" size="sm">{`${count} folded`}</Text>
      </p>
    )
  } else if (batch.clusters.length) {
    body = (
      <ul className="anatomy-clusters">
        {batch.clusters.map(cluster => (
          <ClusterRow key={cluster.key} cluster={cluster} category={batch.category} props={props} />
        ))}
      </ul>
    )
  } else {
    body = (
      <ul className="anatomy-sites">
        {batch.sites.map(site => (
          <SiteRow key={site.id} site={site} props={props} />
        ))}
      </ul>
    )
  }
  return (
    <Group title={words.title} meta={count} actions={toggle} holdsChanges>
      <div className="anatomy-batch" data-batch={batch.category}>
        {body}
      </div>
    </Group>
  )
}

/** One revision: its declarations by kind, a plain list. */
function ExtractionView(props: RendererProps) {
  const entities = props.model.after.entities
  if (!entities.length) return <EmptyDomain>No functions, methods or classes were found.</EmptyDomain>
  return (
    <ContentView>
      <Group title="Declarations" meta={`${entities.length}`}>
        <div className="anatomy-batch">
          <ul className="anatomy-sites">
            {entities.map(entity => (
              <li key={entity.id} className={`anatomy-site${props.selectedId === entity.id ? ' selected' : ''}`} data-entity-id={entity.id}>
                <Inline gap={2}>
                  <button
                    type="button"
                    className="anatomy-name pk-label"
                    onClick={() => {
                      props.onSelect(entity.id)
                    }}
                  >
                    <Code>{entity.label}</Code>
                  </button>
                  <Text tone="muted" size="xs">
                    {entity.kind}
                  </Text>
                  <SiteLink entity={entity} onOpen={props.onOpen} />
                </Inline>
              </li>
            ))}
          </ul>
        </div>
      </Group>
    </ContentView>
  )
}

export function View(props: RendererProps) {
  const metadata = metadataOf(props)
  const classifications = useMemo(() => classificationsOf(metadata), [metadata])
  const batches = useMemo(() => (classifications ? batchesOf(props.model.entities, classifications) : []), [props.model, classifications])
  if (!props.comparing) return <ExtractionView {...props} />
  if (!classifications) {
    return <EmptyDomain title="No change anatomy">This comparison wasn't made by the change-anatomy comparator.</EmptyDomain>
  }
  if (!batches.length) return <EmptyDomain title="No changes">No function, method or class changed.</EmptyDomain>
  return (
    <ContentView>
      <Stack gap={BATCH_GAP}>
        {batches.map(batch => (
          <BatchGroup key={batch.category} batch={batch} props={props} />
        ))}
      </Stack>
    </ContentView>
  )
}
