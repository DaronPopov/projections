import {useMemo, type CSSProperties} from 'react'
import {identifier, type EntityChange} from '@githubnext/projections-renderer-sdk/presentation'
import {
  changeMark,
  classifyChange,
  isChanged,
  presentedEmphasis,
  regionRuns,
  type RegionRunProps,
  type ScopeView,
} from '@githubnext/projections-renderer-kit'
import {ChangeStatus, EmptyDomain, Fold, Group, Icon, useFolds, type RendererProps} from '@githubnext/projections-renderer-kit/react'
import type {Entity} from '@githubnext/projections-schemas'
import type {accepts} from './accepts.js'
import {flowGroups, flowOf, shortName, type Flow} from './bands.js'
import {Details, Shape} from './details.js'
import {buildSurface, dataOf, text, typeNames, type Band, type Message, type PayloadType, type Side, type Surface} from './model.js'
import {metadataOf, type SurfaceMetadata} from './metadata.js'
import {shapeOf} from './shapes.js'

/** Inline style with the custom properties the stylesheet reads (`--emphasis`). */
type Style = CSSProperties & Record<`--${string}`, string | number>

const emphasisStyle = (emphasis: number): Style => ({'--emphasis': emphasis})

const inScope = (band: Band, scope: ScopeView | undefined) => !scope || band.messages.some(message => scope.shown.has(message.row.id))

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

/**
 * The change an item marks as a kit region in the diff: an added or removed one, and nothing in a held pane. A modified item marks only what
 * changed in it (its old and new types), so it is no region.
 */
function regionMark(frame: Pick<Frame, 'diff'>, row: EntityChange<Entity>): 'added' | 'removed' | undefined {
  if (!frame.diff) return undefined
  const change = classifyChange(row)
  return change === 'added' || change === 'removed' ? change : undefined
}

/** A list's rows as kit change runs: neighbouring added (or removed) rows join into one region with one edge. */
const runsOf = (messages: readonly Message[], frame: Pick<Frame, 'diff'>) =>
  regionRuns(messages.map(message => regionMark(frame, message.row)))

const lowerFirst = (value: string) => value.charAt(0).toLowerCase() + value.slice(1)

/** What every item of a frame needs from the view. */
interface Frame {
  comparing: boolean
  /** Whether this is the diff: change regions are drawn only there, so a held pane's endpoints stay plain. */
  diff: boolean
  surface: Surface
  selectedId: string | null
  onSelect: (id: string | null) => void
  emphasis: (row: EntityChange<Entity>) => number
  /** The Changes scope, while the host shows only a comparison's changes and their context. */
  scope: ScopeView | undefined
  /** The methods that carry the selected payload type, if a type is selected. */
  carriers: ReadonlySet<string>
}

/** Who starts a message and whether it waits, in words: a run's heading and a glyph's accessible name. */
const flowWords: Record<Flow, string> = {
  editorAsks: 'Editor requests',
  editorTells: 'Editor notifies',
  both: 'Both ways',
  serverTells: 'Server notifies',
  serverAsks: 'Server requests',
}

/**
 * A message's flow as a glyph: an arrow toward whoever receives it (right for the server, left for the editor), with a
 * lighter return arrow beneath when the sender waits for an answer, and a head at each end when it travels both ways.
 */
function Glyph({flow}: {flow: Flow}) {
  const right = 'M2 6h10M9 3l3 3-3 3'
  const left = 'M14 6H4M7 3L4 6l3 3'
  const returnLeft = 'M13 12H6M8 10.5L6 12l2 1.5'
  const returnRight = 'M3 12h7M8 10.5l2 1.5-2 1.5'
  const paths: Record<Flow, [string, string?]> = {
    editorAsks: [right, returnLeft],
    editorTells: ['M2 8h10M9 5l3 3-3 3'],
    both: ['M2 8h12M5 5L2 8l3 3M11 5l3 3-3 3'],
    serverTells: ['M14 8H4M7 5L4 8l3 3'],
    serverAsks: [left, returnRight],
  }
  const [main, back] = paths[flow]
  return (
    <svg className="lsf-glyph" viewBox="0 0 16 16" role="img" aria-label={flowWords[flow]} data-flow={flow}>
      <path d={main} />
      {back !== undefined && <path d={back} data-return="" />}
    </svg>
  )
}

/** A payload expression, its old version struck through before the new one where it changed. */
function Payload({value, previous}: {value: string | undefined; previous: string | undefined}) {
  const shown = value ?? 'unit'
  if (previous === undefined || previous === value) return <>{shown}</>
  return (
    <>
      <del data-change-hue="removed">{previous}</del>
      <span aria-hidden="true"> → </span>
      <ins data-change-hue="added">{shown}</ins>
    </>
  )
}

/** What a message carries at a glance, in the card's columns: its params, and for a request what comes back. */
function Signature({message}: {message: Message}) {
  const previous = message.previous ? dataOf(message.previous) : undefined
  const previousParams = previous ? text(previous.params) : undefined
  const previousResult = previous ? text(previous.result) : undefined
  const request = message.kind === 'request'
  return (
    <span className="lsf-signature" {...identifier} data-kind={message.kind}>
      <span className="lsf-params pk-truncate" title={message.params ?? 'unit'}>
        <Payload value={message.params} previous={previousParams} />
      </span>
      {request && (
        <span className="lsf-result pk-truncate" title={message.result ?? 'unit'}>
          <span className="lsf-yields" aria-label="returns">
            {'→ '}
          </span>
          <Payload value={message.result} previous={previousResult} />
        </span>
      )}
    </span>
  )
}

/** Marks and status shared by a method row and a standard method. */
function useItem(frame: Frame, row: EntityChange<Entity>) {
  const emphasis = frame.emphasis(row)
  return {
    emphasis,
    selected: frame.selectedId === row.id,
    attributes: {
      'data-entity-id': row.id,
      'data-projections-unit': '',
      'data-emphasized': emphasis > 0.01 ? '' : undefined,
      'data-carrier': frame.carriers.has(row.id) ? '' : undefined,
      style: emphasisStyle(emphasis),
    },
  }
}

/** One of the server's own methods: its flow, its name within the area, what it carries, and its change. */
function MethodRow({message, band, frame, run}: {message: Message; band: Band; frame: Frame; run: RegionRunProps}) {
  const {row} = message
  const {emphasis, selected, attributes} = useItem(frame, row)
  const {className: region, ...marks} = run
  const specKind = text(dataOf(message.entity).specKind)
  return (
    <li
      className={region ? `lsf-method ${region}` : 'lsf-method'}
      {...attributes}
      {...(frame.comparing && isChanged(row) ? changeMark(row) : {})}
      {...marks}
    >
      <Glyph flow={flowOf(message)} />
      <span className="lsf-name">
        <button
          type="button"
          className="lsf-method-name pk-truncate"
          {...identifier}
          title={message.method}
          aria-pressed={selected}
          onClick={() => frame.onSelect(row.id)}
        >
          {shortName(band, message.method)}
        </button>
        {specKind !== undefined && (
          <span className="lsf-flag" title={`LSP defines it as a ${specKind}`}>
            <Icon name="warning" />
          </span>
        )}
      </span>
      <Signature message={message} />
      {frame.comparing && <ChangeStatus className="lsf-status" change={row} emphasis={emphasis} />}
      {selected && <Details message={message} surface={frame.surface} />}
    </li>
  )
}

/** A feature area: its methods by who starts them, unchanged runs folded in the Changes scope. */
function AreaCard({band, frame}: {band: Band; frame: Frame}) {
  const {entries, expand, collapse} = useFolds(band.messages, message => message.row.id, frame.scope)
  if (!inScope(band, frame.scope)) return null
  const shown = new Set(entries.flatMap(entry => (entry.type === 'item' ? [entry.item.row.id] : [])))
  const folds = entries.filter(entry => entry.type === 'fold')
  return (
    <Group
      className="lsf-area"
      title={band.title}
      titleFont={band.declared ? 'text' : 'code'}
      meta={plural(band.messages.length, 'method')}
      level={3}
    >
      <div className="lsf-flows">
        {flowGroups(band).map(group => {
          const listed = group.messages.filter(message => shown.has(message.row.id))
          if (!listed.length) return null
          const runs = runsOf(listed, frame)
          return (
            <section key={group.flow} className="lsf-flow" aria-label={flowWords[group.flow]}>
              <h4 className="lsf-flow-title">{flowWords[group.flow]}</h4>
              <ul className="lsf-methods">
                {listed.map((message, index) => (
                  <MethodRow key={message.row.id} message={message} band={band} frame={frame} run={runs[index] ?? {}} />
                ))}
              </ul>
            </section>
          )
        })}
        {folds.map(entry => (
          <Fold
            key={`fold:${entry.key}`}
            className="lsf-fold"
            count={entry.items.length}
            noun="methods"
            open={entry.open}
            onToggle={() => (entry.open ? collapse(entry.key) : expand(entry.key))}
          />
        ))}
      </div>
    </Group>
  )
}

/**
 * The payload types more than one method carries, the editor and server's shared vocabulary, and who uses each; in a
 * comparison, also every type that changed.
 */
function SharedTypes({frame, bands}: {frame: Frame; bands: readonly Band[]}) {
  const {surface, scope} = frame
  const areaOf = new Map(bands.flatMap(band => band.messages.map(message => [message.method, band.title] as const)))
  const shared = surface.types
    .map(type => ({type, carriers: surface.carriers.get(type.row.id) ?? []}))
    // Shared by more than one method, or changed: a payload's change shows here even when one method carries it.
    .filter(
      ({type, carriers}) => (carriers.length > 1 || (frame.comparing && isChanged(type.row))) && (!scope || scope.shown.has(type.row.id)),
    )
    .toSorted((a, b) => b.carriers.length - a.carriers.length || a.type.name.localeCompare(b.type.name))
  if (!shared.length) return null
  const selected = shared.find(({type}) => type.row.id === frame.selectedId)
  const typeRuns = regionRuns(shared.map(({type}) => regionMark(frame, type.row)))
  return (
    <Group
      className="lsf-shared"
      title="Payload types"
      meta={`${plural(shared.length, 'type')} ${frame.comparing ? 'shared or changed' : 'shared'}`}
      level={3}
    >
      <ul className="lsf-types">
        {shared.map(({type, carriers}, index) => (
          <TypeRow key={type.row.id} type={type} carriers={carriers} areaOf={areaOf} frame={frame} run={typeRuns[index] ?? {}} />
        ))}
      </ul>
      {selected && (
        <div className="lsf-type-shape">
          <Shape type={selected.type} surface={surface} depth={2} seen={new Set([selected.type.row.id])} />
        </div>
      )}
    </Group>
  )
}

function TypeRow({
  type,
  carriers,
  areaOf,
  frame,
  run,
}: {
  type: PayloadType
  carriers: string[]
  areaOf: ReadonlyMap<string, string>
  frame: Frame
  run: RegionRunProps
}) {
  const {emphasis, selected, attributes} = useItem(frame, type.row)
  const {className: region, ...marks} = run
  const areas = [...new Set(carriers.map(method => areaOf.get(method)).filter(area => area !== undefined))]
  // A type no method carries directly is a field of other payloads: name them instead.
  const parents = carriers.length
    ? []
    : frame.surface.types
        .filter(other => {
          const shape = shapeOf(other.entity)
          return [...shape.fields, ...shape.cases.flatMap(item => item.fields)].some(field => typeNames(field.type).includes(type.name))
        })
        .map(other => other.name)
  return (
    <li
      className={region ? `lsf-type ${region}` : 'lsf-type'}
      {...attributes}
      {...(frame.comparing && isChanged(type.row) ? changeMark(type.row) : {})}
      {...marks}
    >
      <button
        type="button"
        className="lsf-type-name pk-truncate"
        {...identifier}
        aria-pressed={selected}
        onClick={() => frame.onSelect(type.row.id)}
      >
        {type.name}
      </button>
      <span className="lsf-type-use">
        {carriers.length > 0 ? (
          <>
            {plural(carriers.length, 'method')}
            {areas.length > 0 && <span className="lsf-type-areas"> in {areas.join(', ')}</span>}
          </>
        ) : (
          <>
            A field of <span className="lsf-type-areas">{parents.length ? parents.join(', ') : 'another payload'}</span>
          </>
        )}
      </span>
      {frame.comparing && <ChangeStatus className="lsf-status" change={type.row} emphasis={emphasis} />}
    </li>
  )
}

/** A standard method in the capability strip: its flow and its name within its namespace. */
function StandardItem({message, band, frame}: {message: Message; band: Band; frame: Frame}) {
  const {row} = message
  const {emphasis, selected, attributes} = useItem(frame, row)
  const specKind = text(dataOf(message.entity).specKind)
  return (
    <li
      className={regionMark(frame, row) ? 'lsf-capability pk-region' : 'lsf-capability'}
      {...attributes}
      {...(frame.comparing && isChanged(row) ? changeMark(row) : {})}
    >
      <Glyph flow={flowOf(message)} />
      <button
        type="button"
        className="lsf-capability-name"
        {...identifier}
        title={message.method}
        aria-pressed={selected}
        onClick={() => frame.onSelect(row.id)}
      >
        {shortName(band, message.method)}
      </button>
      {specKind !== undefined && (
        <span className="lsf-flag" title={`LSP defines it as a ${specKind}`}>
          <Icon name="warning" />
        </span>
      )}
      {frame.comparing && <ChangeStatus className="lsf-status" change={row} emphasis={emphasis} />}
    </li>
  )
}

/** Standard LSP, quieter: one line per namespace, what the server advertises and what it sends, then what it doesn't. */
function StandardPanel({bands, frame, metadata}: {bands: readonly Band[]; frame: Frame; metadata: SurfaceMetadata}) {
  const listed = bands.filter(band => inScope(band, frame.scope))
  const all = bands.flatMap(band => band.messages)
  const mismatches = all.filter(message => text(dataOf(message.entity).specKind) !== undefined)
  const selected = all.find(message => message.row.id === frame.selectedId)
  if (!listed.length && !metadata.unadvertised.length) return null
  const title = `Standard LSP${metadata.lspVersion ? ` ${metadata.lspVersion}` : ''}`
  return (
    <Group className="lsf-standard" title={title} meta={plural(all.length, 'method')} level={3} padded>
      {mismatches.map(message => (
        <p key={message.row.id} className="lsf-mismatch">
          <Icon name="warning" />
          <span>
            <code>{message.method}</code> is sent as a {message.kind}; LSP defines a {text(dataOf(message.entity).specKind)}.
          </span>
        </p>
      ))}
      <dl className="lsf-namespaces">
        {listed.map(band => (
          <div key={band.id} className="lsf-namespace">
            <dt {...identifier}>{band.title}</dt>
            <dd>
              <ul className="lsf-capabilities">
                {band.messages
                  .filter(message => !frame.scope || frame.scope.shown.has(message.row.id))
                  .map(message => (
                    <StandardItem key={message.row.id} message={message} band={band} frame={frame} />
                  ))}
              </ul>
            </dd>
          </div>
        ))}
      </dl>
      {selected && (
        <div className="lsf-standard-details">
          <p className="lsf-standard-name">
            <code>{selected.method}</code>
          </p>
          <Details message={selected} surface={frame.surface} />
        </div>
      )}
      {metadata.unadvertised.length > 0 && (
        <details className="lsf-unadvertised">
          <summary>{plural(metadata.unadvertised.length, 'more handler')} registered but not advertised</summary>
          <p>
            The server registers these, but its capabilities don't offer them, so an editor never sends them:{' '}
            {metadata.unadvertised.map((method, index) => (
              <span key={method}>
                {index > 0 && ', '}
                <code>{method}</code>
              </span>
            ))}
          </p>
        </details>
      )}
      <p className="lsf-provenance">
        {metadata.server ?? 'The server'}, read from the running server
        {metadata.client && <> as an editor with {lowerFirst(metadata.client)}</>}.
      </p>
    </Group>
  )
}

function extractionMetadata(props: RendererProps<typeof accepts>, side: Side): unknown {
  const {init} = props
  const extraction = init.mode === 'comparison' ? (side === 'before' ? init.before : init.after) : init.extraction
  return extraction.metadata
}

/**
 * A language server as a feature map: what it does for an editor beyond standard LSP, one card per feature area (a
 * declared feature, else a method namespace), each listing its methods by who starts them, with a glyph for the flow
 * and what each carries; the payload types the areas share; then standard LSP, quieter, as one line per namespace.
 */
export function LanguageServerView(props: RendererProps<typeof accepts>) {
  const {comparing, diff, model, selectedId} = props
  const side: Side = !comparing ? 'after' : diff ? 'diff' : props.progress < 0.5 ? 'before' : 'after'
  const surface = useMemo(() => buildSurface(model, side), [model, side])
  const metadata = metadataOf(extractionMetadata(props, side))
  const carriers = useMemo(() => {
    const type = surface.types.find(item => item.row.id === selectedId)
    if (!type) return new Set<string>()
    return new Set(
      surface.messages
        .filter(message =>
          [message.params, message.result, text(dataOf(message.entity).carries)].some(value => typeNames(value).includes(type.name)),
        )
        .map(message => message.row.id),
    )
  }, [surface, selectedId])
  if (!surface.messages.length) {
    return <EmptyDomain title="No messages">This revision's server registers no methods.</EmptyDomain>
  }
  const frame: Frame = {
    comparing,
    diff,
    surface,
    selectedId,
    onSelect: props.onSelect,
    scope: props.scope,
    carriers,
    emphasis: row => (!comparing || !isChanged(row) ? 0 : diff ? props.emphasis(row, row.id) : presentedEmphasis(row, props.highlighting)),
  }
  return (
    <div className="lsf-view pk-stage" data-projections-content="" data-comparing={comparing ? '' : undefined}>
      {/* Every panel takes the same column width: cards side by side where they fit, one column on a phone. */}
      <div className="lsf-panels">
        {surface.custom.map(band => (
          <AreaCard key={band.id} band={band} frame={frame} />
        ))}
        <SharedTypes frame={frame} bands={surface.custom} />
        <StandardPanel bands={surface.standard} frame={frame} metadata={metadata} />
      </div>
    </div>
  )
}
