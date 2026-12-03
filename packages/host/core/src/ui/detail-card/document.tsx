// PROTOTYPE: draws a renderer's details document (`DetailsDocument`) on the host's details surface, in the host's own
// type and colors: facts as a label/value list, values inline, type shapes as a tree whose nested types open on demand,
// code, notes, and headed sections. Changes are text marks (struck through before, an arrow, then after), never pills.
import type {ReactNode} from 'react'
import {CircleCheck, TriangleAlert} from 'lucide-react'
import type {
  DetailsBlock,
  DetailsChange,
  DetailsDocument,
  DetailsFact,
  DetailsField,
  DetailsShape,
} from '@githubnext/projections-renderer-sdk/protocol'
import {Prose} from '../prose.js'
import {cn} from '../lib/utils.js'
import {heading, section} from './sections.js'

const hue: Record<DetailsChange, string> = {added: 'pj:text-added', removed: 'pj:text-removed', modified: 'pj:text-modified'}
const sign: Record<DetailsChange, string> = {added: '+', removed: '−', modified: '~'}
const words: Record<DetailsChange, string> = {added: 'Added', removed: 'Removed', modified: 'Changed'}
const code = 'pj:font-mono pj:text-[0.92em]'

/** Code that may wrap after its dots and bars (`ServerCapabilities.<wbr>diagnosticProvider`), not mid-word. */
export function Breakable({text}: {text: string}) {
  const parts = text.split(/(?<=[.|])/u)
  return (
    <>
      {parts.map((part, index) => (
        // The parts are positional slices of one string; they never reorder.
        // eslint-disable-next-line @eslint-react/no-array-index-key
        <span key={index}>
          {index > 0 && <wbr />}
          {part}
        </span>
      ))}
    </>
  )
}

/** A value with its change: `was` struck through, an arrow, then the value, in the change's hue. */
export function Marked({
  children,
  was,
  change,
  mono,
}: {
  children?: ReactNode
  was?: string | undefined
  change?: DetailsChange | undefined
  mono?: boolean | undefined
}) {
  const font = mono ? code : undefined
  if (!change) return <span className={cn('pj:break-words', font)}>{children}</span>
  return (
    <span className="pj:break-words" data-change={change}>
      {was !== undefined && (
        <>
          <del className={cn(hue.removed, font)}>
            <span className="pj:sr-only">was </span>
            {was}
          </del>
          <span aria-hidden="true" className="pj:px-1 pj:text-muted-foreground">
            →
          </span>
        </>
      )}
      {change === 'removed' ? (
        <del className={cn(hue.removed, font)}>
          <span className="pj:sr-only">{words.removed}: </span>
          {children}
        </del>
      ) : (
        <ins className={cn('pj:no-underline', was !== undefined ? hue.added : hue[change], font)}>
          <span className="pj:sr-only">{was !== undefined ? ', now ' : `${words[change]}: `}</span>
          {children}
        </ins>
      )}
    </span>
  )
}

function Tone({tone}: {tone?: 'warning' | 'success' | 'neutral' | undefined}) {
  if (tone === 'warning') return <TriangleAlert aria-label="Warning" className="pj:mt-0.5 pj:size-3.5 pj:shrink-0" />
  if (tone === 'success') return <CircleCheck aria-label="Matches" className="pj:mt-0.5 pj:size-3.5 pj:shrink-0 pj:text-muted-foreground" />
  return null
}

function Facts({label, items}: {label?: string | undefined; items: readonly DetailsFact[]}) {
  return (
    <dl className="ph-doc-facts pj:grid pj:grid-cols-[minmax(5.5rem,auto)_1fr] pj:gap-x-3 pj:gap-y-1.5 pj:text-xs" aria-label={label}>
      {items.map(item => (
        <div key={item.label} className="pj:contents">
          <dt className="pj:text-muted-foreground">
            {item.change && !item.was ? <Marked change={item.change}>{item.label}</Marked> : item.label}
          </dt>
          <dd className="pj:flex pj:min-w-0 pj:items-start pj:gap-1.5">
            <Tone tone={item.tone} />
            <span className="pj:min-w-0">
              {item.value !== undefined && (
                <Marked change={item.change} was={item.was} mono={item.code}>
                  {item.code ? <Breakable text={item.value} /> : <Prose>{item.value}</Prose>}
                </Marked>
              )}
              {item.note && (
                <span className="pj:block pj:text-muted-foreground">
                  <Prose>{item.note}</Prose>
                </span>
              )}
            </span>
          </dd>
        </div>
      ))}
    </dl>
  )
}

/** One field of a shape: `name?: type`, its change, and the type's own shape behind a disclosure. */
function Field({field, depth}: {field: DetailsField; depth: number}) {
  const line = (
    <span className="pj:min-w-0 pj:break-words">
      <Marked change={field.change} mono>
        {field.name}
        {field.optional ? '?' : ''}
      </Marked>
      <span className={cn(code, 'pj:text-muted-foreground')}>: </span>
      <Marked change={field.change === 'modified' ? 'modified' : undefined} was={field.was} mono>
        <span className={field.change === 'modified' ? undefined : 'pj:text-muted-foreground'}>{field.type}</span>
      </Marked>
      {field.note && (
        <span className="pj:ml-1.5 pj:text-muted-foreground">
          <Prose>{field.note}</Prose>
        </span>
      )}
    </span>
  )
  if (!field.shape) return <li className="pj:py-0.5 pj:pl-4">{line}</li>
  return (
    <li className="pj:py-0.5">
      <details className="ph-doc-nested" open={field.open === true}>
        <summary className="pj:flex pj:cursor-pointer pj:list-none pj:items-start pj:gap-1 pj:rounded-xs pj:focus-visible:outline-hidden pj:focus-visible:ring-1 pj:focus-visible:ring-ring pj:[&::-webkit-details-marker]:hidden">
          <span
            aria-hidden="true"
            className="pj:w-3 pj:shrink-0 pj:text-center pj:text-muted-foreground pj:transition-transform pj:[details[open]>summary>&]:rotate-90"
          >
            ›
          </span>
          {line}
        </summary>
        <div className="pj:ml-1.5 pj:border-l pj:border-divider pj:pl-2">
          <Shape shape={field.shape} depth={depth + 1} />
        </div>
      </details>
    </li>
  )
}

function Fields({fields, depth}: {fields: readonly DetailsField[]; depth: number}) {
  return (
    <ul className="ph-doc-fields pj:flex pj:min-w-0 pj:flex-col pj:text-xs">
      {fields.map(field => (
        <Field key={field.name} field={field} depth={depth} />
      ))}
    </ul>
  )
}

/** A type's shape: its name and form, then its fields, union cases or enum values. */
function Shape({shape, depth}: {shape: DetailsShape; depth: number}) {
  return (
    <div className="ph-doc-shape pj:flex pj:min-w-0 pj:flex-col pj:gap-0.5">
      <p className="pj:text-xs">
        <code className={code}>{shape.name}</code>
        {shape.form && <span className="pj:ml-1.5 pj:text-muted-foreground">{shape.form}</span>}
        {shape.note && (
          <span className="pj:ml-1.5 pj:text-muted-foreground">
            · <Prose>{shape.note}</Prose>
          </span>
        )}
      </p>
      {shape.fields && shape.fields.length > 0 && <Fields fields={shape.fields} depth={depth} />}
      {shape.cases?.map(item => (
        <div key={item.name} className="pj:flex pj:min-w-0 pj:flex-col pj:gap-0.5 pj:pt-1">
          <p className={cn('pj:text-xs', code)}>
            <span className="pj:text-muted-foreground">| </span>
            <Marked change={item.change} mono>
              {item.name}
            </Marked>
          </p>
          {item.fields && item.fields.length > 0 && (
            <div className="pj:ml-1.5 pj:border-l pj:border-divider pj:pl-2">
              <Fields fields={item.fields} depth={depth} />
            </div>
          )}
        </div>
      ))}
      {shape.values && shape.values.length > 0 && (
        <p className={cn('pj:flex pj:flex-wrap pj:gap-x-2 pj:pl-4 pj:text-xs', code)}>
          {shape.values.map(item => (
            <Marked key={item.value} change={item.change} mono>
              {item.change ? `${sign[item.change]}${item.value}` : item.value}
            </Marked>
          ))}
        </p>
      )}
    </div>
  )
}

function Block({block}: {block: DetailsBlock}): ReactNode {
  switch (block.kind) {
    case 'facts':
      return <Facts label={block.label} items={block.items} />
    case 'values':
      return (
        <p className="pj:text-xs" aria-label={block.label}>
          <span className="pj:text-muted-foreground">{block.label}: </span>
          {block.items.map((item, index) => (
            <span key={item.value}>
              {index > 0 && ', '}
              <Marked change={item.change} was={item.was} mono={block.code}>
                {item.change && !item.was ? `${sign[item.change]}${item.value}` : item.value}
              </Marked>
            </span>
          ))}
        </p>
      )
    case 'shape':
      return (
        <div className="pj:flex pj:min-w-0 pj:flex-col pj:gap-1">
          {block.label && <p className={heading}>{block.label}</p>}
          {block.shape ? (
            <Shape shape={block.shape} depth={0} />
          ) : (
            <p className="pj:text-xs">
              <Marked change={block.change} was={block.was} mono>
                {block.type}
              </Marked>
            </p>
          )}
        </div>
      )
    case 'code':
      return (
        <pre className={cn('pj:overflow-x-auto pj:rounded-md pj:bg-surface-inset pj:p-2 pj:text-xs', code)}>
          <code>{block.text}</code>
        </pre>
      )
    case 'note':
      return (
        <p className="pj:flex pj:items-start pj:gap-1.5 pj:text-xs">
          <Tone tone={block.tone} />
          <span>
            <Prose>{block.text}</Prose>
          </span>
        </p>
      )
    case 'section':
      return null
  }
}

/**
 * A renderer's details document: its summary, then its blocks; a `section` block becomes a card section of its own,
 * with a heading, ruled off from the others as the host's sections are.
 */
export function DetailsDocumentView({document, id}: {document: DetailsDocument; id: string}) {
  const loose: DetailsBlock[] = []
  const sections: Extract<DetailsBlock, {kind: 'section'}>[] = []
  for (const block of document.blocks) {
    if (block.kind === 'section') sections.push(block)
    else loose.push(block)
  }
  return (
    <>
      {(Boolean(document.summary) || loose.length > 0) && (
        <section className={cn('ph-doc', section, 'pj:gap-2')}>
          {document.summary && (
            <p className="pj:text-xs pj:text-muted-foreground">
              <Prose>{document.summary}</Prose>
            </p>
          )}
          {loose.map((block, index) => (
            // Blocks are positional: a document is replaced whole, never reordered.
            // eslint-disable-next-line @eslint-react/no-array-index-key
            <Block key={index} block={block} />
          ))}
        </section>
      )}
      {sections.map((block, index) => (
        <section key={block.title} className={cn('ph-doc-section', section, 'pj:gap-2')} aria-labelledby={`${id}-doc-${index}`}>
          <h4 id={`${id}-doc-${index}`} className={heading}>
            {block.title}
          </h4>
          {block.blocks.map((child, childIndex) => (
            // eslint-disable-next-line @eslint-react/no-array-index-key
            <Block key={childIndex} block={child} />
          ))}
        </section>
      ))}
    </>
  )
}
