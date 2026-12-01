import {useMemo, type CSSProperties, type ReactNode} from 'react'
import {identifier, type EntityChange} from '@githubnext/projections-renderer-sdk/presentation'
import {changeMark, isChanged, presentedEmphasis, type ScopeView} from '@githubnext/projections-renderer-kit'
import {ChangeStatus, EmptyDomain, Fold, Icon, useFolds, type RendererProps} from '@githubnext/projections-renderer-kit/react'
import type {Entity} from '@githubnext/projections-schemas'
import type {accepts} from './accepts.js'
import {buildSurface, dataOf, text, typeNames, type Band, type Message, type PayloadType, type Side, type Surface} from './model.js'
import {metadataOf, type SurfaceMetadata} from './metadata.js'
import {shapeOf} from './shapes.js'

/** Inline style with the custom properties the stylesheet reads (`--emphasis`). */
type Style = CSSProperties & Record<`--${string}`, string | number>

const inScope = (band: Band, scope: ScopeView | undefined) => !scope || band.messages.some(message => scope.shown.has(message.row.id))

const emphasisStyle = (emphasis: number): Style => ({'--emphasis': emphasis})

const lowerFirst = (value: string) => value.charAt(0).toLowerCase() + value.slice(1)

/** What every row of a frame needs from the view. */
interface Frame {
  comparing: boolean
  diff: boolean
  reducedMotion: boolean
  surface: Surface
  selectedId: string | null
  onSelect: (id: string | null) => void
  emphasis: (row: EntityChange<Entity>) => number
  /** The Changes scope, while the host shows only a comparison's changes and their context. */
  scope: ScopeView | undefined
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

/** An arrowhead pointing along the line it ends: right, or left when `flip`. */
function Head({flip = false, open = false}: {flip?: boolean; open?: boolean}) {
  return (
    <svg className="ls-head" viewBox="0 0 8 10" aria-hidden="true" data-flip={flip ? '' : undefined}>
      <path d="M0 0 L8 5 L0 10 Z" data-open={open ? '' : undefined} />
    </svg>
  )
}

/**
 * One wire between the lanes. It runs from the sender's rail, where the method's name sits, to the receiver's, where
 * its arrowhead lands, the payload's type just before the head. A reply runs back underneath, dotted, its result's type
 * at the end it leaves from, so a request's two types stack at the end that answers it.
 */
function Wire({
  leg,
  toward,
  label,
  payload,
  previousPayload,
  both = false,
  answered = false,
}: {
  leg: 'call' | 'reply'
  toward: 'server' | 'editor'
  label?: ReactNode
  payload?: string | undefined
  previousPayload?: string | undefined
  both?: boolean
  /** A compact request: its reply runs dotted beneath the call in the same wire, back to an open head at the start. */
  answered?: boolean
}) {
  const flip = toward === 'editor'
  const changed = previousPayload !== undefined && previousPayload !== payload
  const shaft = (
    <span className="ls-shaft" aria-hidden="true">
      {both && <Head flip={!flip} />}
      {answered ? (
        <span className="ls-lines">
          <span className="ls-line" />
          <span className="ls-line" data-return="" />
        </span>
      ) : (
        <span className="ls-line" />
      )}
    </span>
  )
  return (
    <div className="ls-wire" data-leg={leg} data-toward={toward} data-answered={answered ? '' : undefined}>
      {leg === 'call' && (answered ? <Head flip={!flip} open /> : <span className="ls-origin" aria-hidden="true" />)}
      {label}
      {leg === 'call' && shaft}
      {payload !== undefined && (
        <span className="ls-payload pk-truncate" {...identifier} title={changed ? `${previousPayload} → ${payload}` : payload}>
          {changed ? (
            <>
              <del data-change-hue="removed">{previousPayload}</del>
              <span aria-hidden="true"> → </span>
              <ins data-change-hue="added">{payload}</ins>
            </>
          ) : (
            payload
          )}
        </span>
      )}
      {leg === 'reply' && shaft}
      <Head flip={flip} open={leg === 'reply'} />
    </div>
  )
}

/** A type expression with each payload type it names opened below it, to `depth` levels. */
function TypeTree({expression, surface, depth, seen}: {expression: string; surface: Surface; depth: number; seen: ReadonlySet<string>}) {
  const named = typeNames(expression)
    .map(name => surface.typesByName.get(name))
    .filter((type): type is PayloadType => type !== undefined && !seen.has(type.row.id))
  return (
    <div className="ls-tree">
      <code className="ls-tree-type">{expression}</code>
      {depth > 0 &&
        named.map(type => (
          <Shape key={type.row.id} type={type} surface={surface} depth={depth - 1} seen={new Set([...seen, type.row.id])} />
        ))}
    </div>
  )
}

/** A payload type's fields (or cases, or values), each field's own type opened beneath it while depth remains. */
function Shape({type, surface, depth, seen}: {type: PayloadType; surface: Surface; depth: number; seen: ReadonlySet<string>}) {
  const {form, fields, cases, values} = shapeOf(type.entity)
  const fieldList = (list: typeof fields) => (
    <dl className="ls-fields">
      {list.map(field => (
        <div key={field.name} className="ls-field">
          <dt {...identifier}>
            {field.name}
            {field.optional ? '?' : ''}
          </dt>
          <dd>
            <TypeTree expression={field.type} surface={surface} depth={depth} seen={seen} />
          </dd>
        </div>
      ))}
    </dl>
  )
  return (
    <div className="ls-shape">
      <p className="ls-shape-name">
        <code>{type.name}</code> <span className="ls-shape-form">{form}</span>
      </p>
      {fields.length > 0 && fieldList(fields)}
      {cases.length > 0 && (
        <ul className="ls-cases">
          {cases.map(item => (
            <li key={item.name}>
              <code>| {item.name}</code>
              {item.fields.length > 0 && fieldList(item.fields)}
            </li>
          ))}
        </ul>
      )}
      {values.length > 0 && (
        <p className="ls-values">
          {values.map(value => (
            <code key={value}>{value}</code>
          ))}
        </p>
      )}
    </div>
  )
}

/** What a selected message says about itself: where it comes from, and its payloads opened. */
function Details({message, surface}: {message: Message; surface: Surface}) {
  const data = dataOf(message.entity)
  const facts: {key: string; fact: ReactNode}[] = []
  const capability = text(data.capability),
    member = text(data.member),
    carries = text(data.carries),
    specKind = text(data.specKind)
  if (message.standard && message.direction !== 'toEditor') {
    const fact =
      data.registration === 'dynamic' ? (
        <>
          Registered at run time with <code>client/registerCapability</code>
        </>
      ) : capability !== undefined ? (
        <>
          Advertised in <code>ServerCapabilities.{capability}</code>
        </>
      ) : (
        <>Part of every LSP session</>
      )
    facts.push({key: 'advertised', fact})
  }
  if (!message.standard && message.direction === 'toServer') {
    facts.push({key: 'handler', fact: <>A handler the server registers; LSP doesn't define it</>})
  }
  if (member !== undefined) {
    facts.push({
      key: 'member',
      fact: (
        <>
          Sent by the client member <code>{member}</code>
        </>
      ),
    })
  }
  if (carries !== undefined) {
    facts.push({
      key: 'carries',
      fact: (
        <>
          Carries <code>{carries}</code> as JSON text
        </>
      ),
    })
  }
  if (specKind !== undefined) {
    facts.push({
      key: 'spec-kind',
      fact: (
        <span className="ls-mismatch">
          <Icon name="warning" /> LSP defines it as a {specKind}; this server sends a {message.kind}
        </span>
      ),
    })
  }
  const specParams = text(data.specParams),
    specResult = text(data.specResult)
  return (
    <div className="ls-details">
      {facts.length > 0 && (
        <ul className="ls-facts">
          {facts.map(({key, fact}) => (
            <li key={key}>{fact}</li>
          ))}
        </ul>
      )}
      <div className="ls-payloads">
        {message.params !== undefined && (
          <section>
            <h4>{message.direction === 'toEditor' ? 'The server sends' : 'The editor sends'}</h4>
            <TypeTree expression={message.params} surface={surface} depth={2} seen={new Set()} />
          </section>
        )}
        {message.result !== undefined && (
          <section>
            <h4>{message.direction === 'toEditor' ? 'The editor answers' : 'The server answers'}</h4>
            <TypeTree expression={message.result} surface={surface} depth={2} seen={new Set()} />
          </section>
        )}
      </div>
      {specParams !== undefined && (
        <p className="ls-spec">
          LSP <code>{specParams}</code>
          {specResult !== undefined && (
            <>
              {' '}
              → <code>{specResult}</code>
            </>
          )}
        </p>
      )}
    </div>
  )
}

/** One message as wires between the lanes: a call and, for a request, its reply. */
function MessageRow({message, frame}: {message: Message; frame: Frame}) {
  const {row} = message
  const emphasis = frame.emphasis(row)
  const selected = frame.selectedId === row.id
  const toward = message.direction === 'toEditor' ? 'editor' : 'server'
  const back = toward === 'server' ? 'editor' : 'server'
  const previous = message.previous
  const previousData = previous ? dataOf(previous) : undefined
  const previousParams = text(previousData?.params)
  const previousResult = text(previousData?.result)
  const specKind = text(dataOf(message.entity).specKind)
  const name = (
    <span className="ls-name">
      <button
        type="button"
        className="ls-method pk-truncate"
        {...identifier}
        title={message.method}
        aria-pressed={selected}
        onClick={() => frame.onSelect(row.id)}
      >
        {message.method}
      </button>
      {specKind !== undefined && (
        <span className="ls-flag" title={`LSP defines it as a ${specKind}`}>
          <Icon name="warning" />
        </span>
      )}
      {frame.comparing && <ChangeStatus className="ls-status" change={row} emphasis={emphasis} />}
    </span>
  )
  const marks = frame.comparing && isChanged(row) ? changeMark(row) : {}
  return (
    <li
      className="ls-message"
      data-entity-id={row.id}
      data-projections-unit=""
      data-kind={message.kind}
      data-direction={message.direction}
      data-standard={message.standard ? '' : undefined}
      data-selected={selected ? '' : undefined}
      data-emphasized={emphasis > 0.01 ? '' : undefined}
      data-motion={frame.reducedMotion ? undefined : ''}
      style={emphasisStyle(emphasis)}
      {...marks}
    >
      <Wire
        leg="call"
        toward={toward}
        label={name}
        payload={message.standard ? undefined : message.params}
        previousPayload={message.standard ? undefined : previousParams}
        both={message.direction === 'both'}
        answered={message.standard && message.kind === 'request'}
      />
      {message.kind === 'request' && !message.standard && (
        <Wire leg="reply" toward={back} payload={message.result} previousPayload={previousResult} />
      )}
      {selected && <Details message={message} surface={frame.surface} />}
    </li>
  )
}

/** A namespace's band: its name and what flows each way, then its messages. */
function BandView({band, frame}: {band: Band; frame: Frame}) {
  const {entries, expand, collapse} = useFolds(band.messages, message => message.row.id, frame.scope)
  if (!inScope(band, frame.scope)) return null
  const toServer = band.messages.filter(message => message.direction !== 'toEditor').length
  const toEditor = band.messages.filter(message => message.direction !== 'toServer').length
  return (
    <section className="ls-band" data-custom={band.custom ? '' : undefined} aria-label={band.title}>
      <header className="ls-band-header">
        <h3 className="ls-band-title" {...identifier}>
          {band.title}
        </h3>
        <span className="ls-band-flow">
          {toServer > 0 && (
            <span>
              {toServer} <span aria-label="to the server">→</span>
            </span>
          )}
          {toEditor > 0 && (
            <span>
              <span aria-label="to the editor">←</span> {toEditor}
            </span>
          )}
        </span>
      </header>
      <ul className="ls-messages">
        {entries.map(entry =>
          entry.type === 'item' ? (
            <MessageRow key={entry.item.row.id} message={entry.item} frame={frame} />
          ) : (
            <Fold
              key={`fold:${entry.key}`}
              as="li"
              className="ls-fold"
              count={entry.items.length}
              noun="methods"
              open={entry.open}
              onToggle={() => (entry.open ? collapse(entry.key) : expand(entry.key))}
            />
          ),
        )}
      </ul>
    </section>
  )
}

/** The payload types the server's own messages carry, as chips; a selected one opens its shape and its carriers. */
function Payloads({frame}: {frame: Frame}) {
  const {surface} = frame
  const selected = surface.types.find(type => type.row.id === frame.selectedId)
  const {scope} = frame
  const listed = scope ? surface.types.filter(type => scope.shown.has(type.row.id)) : surface.types
  const carriers = selected ? (surface.carriers.get(selected.row.id) ?? []) : []
  if (!listed.length) return null
  return (
    <section className="ls-types" aria-label="Payload types">
      <h3 className="ls-types-title">Payload types</h3>
      <ul className="ls-chips">
        {listed.map(type => {
          const emphasis = frame.emphasis(type.row)
          const marks = frame.comparing && isChanged(type.row) ? changeMark(type.row) : {}
          return (
            <li
              key={type.row.id}
              className="ls-chip"
              data-entity-id={type.row.id}
              data-projections-unit=""
              data-selected={type.row.id === frame.selectedId ? '' : undefined}
              data-emphasized={emphasis > 0.01 ? '' : undefined}
              style={emphasisStyle(emphasis)}
              {...marks}
            >
              <button
                type="button"
                className="ls-chip-name pk-label"
                {...identifier}
                aria-pressed={type.row.id === frame.selectedId}
                onClick={() => frame.onSelect(type.row.id)}
              >
                {type.name}
              </button>
              {frame.comparing && <ChangeStatus className="ls-status" change={type.row} emphasis={emphasis} />}
            </li>
          )
        })}
      </ul>
      {selected && (
        <div className="ls-details">
          <Shape type={selected} surface={surface} depth={2} seen={new Set([selected.row.id])} />
          {carriers.length > 0 && (
            <p className="ls-carriers">
              Carried by{' '}
              {carriers.map((method, index) => (
                <span key={method}>
                  {index > 0 && ', '}
                  <code>{method}</code>
                </span>
              ))}
            </p>
          )}
        </div>
      )}
    </section>
  )
}

/** The two ends of every wire: the editor's lane and the server's. */
function Ends({metadata}: {metadata: SurfaceMetadata}) {
  return (
    <header className="ls-ends">
      <div className="ls-end" data-end="editor">
        <span className="ls-end-name pk-label">Editor</span>
      </div>
      <div className="ls-end" data-end="server">
        <span className="ls-end-name pk-label">{metadata.server ?? 'Server'}</span>
      </div>
    </header>
  )
}

function extractionMetadata(props: RendererProps<typeof accepts>, side: Side): unknown {
  const {init} = props
  const extraction = init.mode === 'comparison' ? (side === 'before' ? init.before : init.after) : init.extraction
  return extraction.metadata
}

/**
 * A language server's conversation with its editor: the editor's lane on one side, the server's on the other, and
 * every message an arrow between them. A request crosses and its reply comes back dotted beneath it; a notification
 * is one arrow, drawn the way it travels. Messages are banded by namespace, the server's own protocol first and
 * standard LSP after it, quieter. Selecting a message opens its payload types.
 */
export function LanguageServerView(props: RendererProps<typeof accepts>) {
  const {comparing, diff, model} = props
  const side: Side = !comparing ? 'after' : diff ? 'diff' : props.progress < 0.5 ? 'before' : 'after'
  const surface = useMemo(() => buildSurface(model, side), [model, side])
  const metadata = metadataOf(extractionMetadata(props, side))
  if (!surface.messages.length) {
    return <EmptyDomain title="No messages">This revision's server registers no methods.</EmptyDomain>
  }
  const frame: Frame = {
    comparing,
    diff,
    reducedMotion: props.reducedMotion,
    surface,
    selectedId: props.selectedId,
    onSelect: props.onSelect,
    scope: props.scope,
    emphasis: row => (!comparing || !isChanged(row) ? 0 : diff ? props.emphasis(row, row.id) : presentedEmphasis(row, props.highlighting)),
  }
  const customCount = surface.custom.reduce((sum, band) => sum + band.messages.filter(message => !message.standard).length, 0)
  const standardCount = surface.messages.length - customCount
  return (
    <div className="ls-view pk-stage" data-projections-content="">
      <div className="ls-lanes" data-projections-scroll="lanes">
        <Ends metadata={metadata} />
        {surface.custom.some(band => inScope(band, frame.scope)) && (
          <div className="ls-section" data-section="custom">
            <h2 className="ls-section-title">
              Its own protocol <span className="ls-section-count">{plural(customCount, 'method')}</span>
            </h2>
            {surface.custom.map(band => (
              <BandView key={band.id} band={band} frame={frame} />
            ))}
          </div>
        )}
        {surface.standard.some(band => inScope(band, frame.scope)) && (
          <div className="ls-section" data-section="standard">
            <h2 className="ls-section-title">
              Standard LSP{metadata.lspVersion ? ` ${metadata.lspVersion}` : ''}{' '}
              <span className="ls-section-count">{plural(standardCount, 'method')}</span>
            </h2>
            {surface.standard.map(band => (
              <BandView key={band.id} band={band} frame={frame} />
            ))}
          </div>
        )}
        {metadata.unadvertised.length > 0 && (
          <details className="ls-unadvertised">
            <summary>{plural(metadata.unadvertised.length, 'more standard handler')} registered but not advertised</summary>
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
        {metadata.client && <p className="ls-client">Read from the running server, as an editor with {lowerFirst(metadata.client)}.</p>}
      </div>
      <Payloads frame={frame} />
    </div>
  )
}
