// PROTOTYPE: the details document for a selected message or payload type, which the host draws on its details
// surface in place of the inline details this renderer used to open under the selected row.
import type {ComparisonModel} from '@githubnext/projections-renderer-kit'
import type {
  DetailsBlock,
  DetailsChange,
  DetailsDocument,
  DetailsField,
  DetailsFact,
  DetailsShape,
} from '@githubnext/projections-renderer-sdk/protocol'
import {buildSurface, dataOf, text, typeNames, type Field, type Message, type PayloadType, type Surface} from './model.js'
import {metadataOf} from './metadata.js'
import {shapeOf} from './shapes.js'
import {specTypes, specVersion, unionMembers} from './spec.js'

const plain = new Set([
  'string',
  'integer',
  'uinteger',
  'boolean',
  'bool',
  'int',
  'unit',
  'obj',
  'option',
  'DocumentUri',
  'URI',
  'LSPAny',
  'ProgressToken',
  'null',
  'decimal',
  'float',
])

interface Shaped {
  form: string
  fields: Field[]
  cases: {name: string; fields: Field[]}[]
  values: string[]
  /** Where the shape comes from: the extraction, or the LSP specification. */
  source: 'extraction' | 'spec'
}

/** A type's shape by name: the extraction's payload type if it has one, else the specification's. */
function shaped(name: string, surface: Surface | undefined): Shaped | undefined {
  const type = surface?.typesByName.get(name)
  if (type) return {...shapeOf(type.entity), source: 'extraction'}
  const spec = specTypes.get(name)
  if (!spec) return undefined
  return {
    form: spec.form,
    fields: spec.fields ?? [],
    cases: (spec.cases ?? []).map(member => ({name: member, fields: specTypes.get(member)?.fields ?? []})),
    values: spec.values ?? [],
    source: 'spec',
  }
}

/** The first type a type expression names that has a shape to open. */
function namedShape(expression: string, surface: Surface | undefined): string | undefined {
  return typeNames(expression).find(name => !plain.has(name) && shaped(name, surface) !== undefined)
}

/** Fields, each marked against the previous version's, with named types opened `depth` levels down. */
function fieldsOf(
  fields: readonly Field[],
  previous: readonly Field[] | undefined,
  surface: Surface | undefined,
  depth: number,
  seen: ReadonlySet<string>,
): DetailsField[] {
  const before = new Map((previous ?? []).map(item => [item.name, item]))
  const now = fields.map((item): DetailsField => {
    const was = previous ? before.get(item.name) : undefined
    const change: DetailsChange | undefined = !previous
      ? undefined
      : !was
        ? 'added'
        : was.type !== item.type || was.optional !== item.optional
          ? 'modified'
          : undefined
    const named = depth > 0 ? namedShape(item.type, surface) : undefined
    const shape = named && !seen.has(named) ? shapeDocument(named, surface, undefined, depth - 1, new Set([...seen, named])) : undefined
    return {
      name: item.name,
      type: item.type,
      ...(item.optional ? {optional: true} : {}),
      ...(change ? {change} : {}),
      ...(change === 'modified' && was ? {was: `${was.type}${was.optional ? ' (optional)' : ''}`} : {}),
      ...(shape ? {shape} : {}),
    }
  })
  const gone = (previous ?? [])
    .filter(item => !fields.some(field => field.name === item.name))
    .map((item): DetailsField => ({name: item.name, type: item.type, ...(item.optional ? {optional: true} : {}), change: 'removed'}))
  return [...now, ...gone]
}

function shapeDocument(
  name: string,
  surface: Surface | undefined,
  previous: Shaped | undefined,
  depth: number,
  seen: ReadonlySet<string>,
): DetailsShape | undefined {
  const shape = shaped(name, surface)
  if (!shape) return undefined
  const result: DetailsShape = {name, form: shape.form}
  if (shape.fields.length) result.fields = fieldsOf(shape.fields, previous?.fields, surface, depth, seen)
  if (shape.cases.length) {
    result.cases = shape.cases.map(item => ({
      name: item.name,
      fields: fieldsOf(item.fields, previous?.cases.find(old => old.name === item.name)?.fields, surface, depth, seen),
    }))
  }
  if (shape.values.length) {
    const old = previous ? new Set(previous.values) : undefined
    result.values = [
      ...shape.values.map(value => ({value, ...(old && !old.has(value) ? {change: 'added' as const} : {})})),
      ...(previous?.values ?? []).filter(value => !shape.values.includes(value)).map(value => ({value, change: 'removed' as const})),
    ]
  }
  if (shape.source === 'spec') result.note = `as LSP ${specVersion} defines it`
  return result
}

/** A payload expression's shape: one named type, or a union written out as its cases. */
function payloadShape(expression: string, surface: Surface): DetailsShape | undefined {
  const members = unionMembers(expression)
  if (members.length > 1) {
    return {
      name: expression,
      form: 'union',
      cases: members.map(member => {
        const shape = shaped(member, surface)
        const fields = shape ? fieldsOf(shape.fields, undefined, surface, 2, new Set([member])) : []
        return {name: member, fields}
      }),
    }
  }
  const named = namedShape(expression, surface) ?? expression
  const shape = shapeDocument(named, surface, undefined, 2, new Set([named]))
  if (!shape) return undefined
  return expression === named ? shape : {...shape, name: expression}
}

const sameUnion = (a: string, b: string) => {
  const left = unionMembers(a)
  const right = unionMembers(b)
  return left.length === right.length && left.every(member => right.includes(member))
}

/** How the message compares with the specification: its payload types and its kind. */
function specFacts(message: Message): DetailsFact[] {
  const data = dataOf(message.entity)
  const facts: DetailsFact[] = []
  const specParams = text(data.specParams)
  const specResult = text(data.specResult)
  const specKind = text(data.specKind)
  facts.push(
    specKind
      ? {label: 'Kind', value: `LSP defines a ${specKind}; this server sends a ${message.kind}`, tone: 'warning'}
      : {label: 'Kind', value: `A ${message.kind}, as LSP defines it`, tone: 'success'},
  )
  if (specParams && message.params) {
    facts.push(
      specParams === message.params
        ? {label: 'Params', value: `\`${specParams}\`, the same type`, tone: 'success'}
        : {label: 'Params', value: `LSP: \`${specParams}\``, note: `This server: \`${message.params}\``, tone: 'warning'},
    )
  }
  if (specResult && message.result) {
    facts.push(
      specResult === message.result
        ? {label: 'Result', value: `\`${specResult}\`, the same type`, tone: 'success'}
        : sameUnion(specResult, message.result)
          ? {
              label: 'Result',
              value: `LSP's \`${specResult}\`, written out as its ${unionMembers(specResult).length} cases`,
              note: 'The same union under another name',
              tone: 'success',
            }
          : {label: 'Result', value: `LSP: \`${specResult}\``, note: `This server: \`${message.result}\``, tone: 'warning'},
    )
  }
  return facts
}

function messageDocument(message: Message, model: ComparisonModel, surface: Surface, comparing: boolean): DetailsDocument {
  const data = dataOf(message.entity)
  const blocks: DetailsBlock[] = []
  const facts: DetailsFact[] = []
  const flow =
    message.direction === 'toEditor'
      ? 'the server sends it to the editor'
      : message.direction === 'both'
        ? 'either side sends it'
        : 'the editor sends it to the server'
  facts.push({label: 'Kind', value: `${message.kind === 'request' ? 'Request' : 'Notification'}: ${flow}`})
  const capability = text(data.capability)
  if (message.standard && message.direction !== 'toEditor') {
    facts.push(
      data.registration === 'dynamic'
        ? {label: 'Advertised', value: 'At run time, with `client/registerCapability`'}
        : capability
          ? {label: 'Advertised', value: `ServerCapabilities.${capability}`, code: true, note: 'At initialize'}
          : {label: 'Advertised', value: 'Part of every LSP session'},
    )
  }
  if (!message.standard) facts.push({label: 'Protocol', value: "The server's own; LSP doesn't define it"})
  const member = text(data.member)
  if (member) facts.push({label: 'Sent by', value: member, code: true, note: 'A member of the server’s LSP client'})
  const carries = text(data.carries)
  if (carries) facts.push({label: 'Carries', value: `\`${carries}\` as JSON text`})
  blocks.push({kind: 'facts', items: facts})

  const asks = message.direction === 'toEditor' ? 'The server sends' : 'The editor sends'
  const answers = message.direction === 'toEditor' ? 'The editor answers' : 'The server answers'
  if (message.params && message.params !== 'unit') {
    const shape = payloadShape(message.params, surface)
    blocks.push({kind: 'section', title: asks, blocks: [{kind: 'shape', label: '', type: message.params, ...(shape ? {shape} : {})}]})
  }
  if (message.result && message.result !== 'unit') {
    const shape = payloadShape(message.result, surface)
    blocks.push({kind: 'section', title: answers, blocks: [{kind: 'shape', label: '', type: message.result, ...(shape ? {shape} : {})}]})
  }
  if (message.standard) {
    blocks.push({kind: 'section', title: `Against LSP ${specVersion}`, blocks: [{kind: 'facts', items: specFacts(message)}]})
  }

  let summary: string | undefined
  if (comparing && message.row.status === 'added') {
    const earlier = metadataOf(model.before.metadata).unadvertised.includes(message.method)
    summary = earlier
      ? 'Newly advertised. Before this change the server registered a handler for it but didn’t advertise it, so editors never sent it.'
      : 'New in this change.'
  } else if (comparing && message.row.status === 'removed') summary = 'No longer part of the protocol after this change.'
  return {...(summary ? {summary} : {}), blocks}
}

function typeDocument(type: PayloadType, surface: Surface, previous: Surface | undefined, comparing: boolean): DetailsDocument {
  const carriers = surface.carriers.get(type.row.id) ?? []
  const before = comparing && type.row.status === 'modified' && previous ? shaped(type.name, previous) : undefined
  const shape = shapeDocument(type.name, surface, before, 1, new Set([type.name]))
  const name = text(dataOf(type.entity).fullName) ?? type.row.id.replace(/^type:/u, '')
  const blocks: DetailsBlock[] = [
    {kind: 'facts', items: [{label: 'Declared as', value: name, code: true}]},
    ...(carriers.length ? [{kind: 'values' as const, label: 'Carried by', code: true, items: carriers.map(value => ({value}))}] : []),
  ]
  if (shape) {
    blocks.push({
      kind: 'section',
      title: type.row.status === 'modified' ? 'Its shape, as changed' : 'Its shape',
      blocks: [{kind: 'shape', label: '', type: type.name, shape}],
    })
  }
  return {blocks}
}

/** The details document for the selected row: a message's or a payload type's; `null` for anything else. */
export function describe({id, model, comparing}: {id: string; model: ComparisonModel; comparing: boolean}): DetailsDocument | null {
  const surface = buildSurface(model, 'diff')
  const message = surface.messages.find(item => item.row.id === id)
  if (message) return messageDocument(message, model, surface, comparing)
  const type = surface.types.find(item => item.row.id === id)
  if (type) return typeDocument(type, surface, comparing ? buildSurface(model, 'before') : undefined, comparing)
  return null
}
