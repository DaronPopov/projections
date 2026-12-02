import type {ReactNode} from 'react'
import {identifier} from '@githubnext/projections-renderer-sdk/presentation'
import {Icon} from '@githubnext/projections-renderer-kit/react'
import {dataOf, text, typeNames, type Message, type PayloadType, type Surface} from './model.js'
import {shapeOf} from './shapes.js'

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
export function Shape({type, surface, depth, seen}: {type: PayloadType; surface: Surface; depth: number; seen: ReadonlySet<string>}) {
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
export function Details({message, surface}: {message: Message; surface: Surface}) {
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
