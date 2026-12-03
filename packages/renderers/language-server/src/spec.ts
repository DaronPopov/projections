// PROTOTYPE: an excerpt of the LSP 3.18 specification's payload types, for the standard methods the prototype
// describes. The extraction carries only the types the server's own messages use; a real version has the extractor
// emit the specification's types (from its metaModel.json) as entities, so no renderer keeps a copy.
import type {Field} from './model.js'

export interface SpecType {
  form: 'interface' | 'union' | 'enum' | 'alias'
  fields?: Field[]
  /** A union's member types, by name. */
  cases?: string[]
  values?: string[]
  /** Literal values a field always has, shown as its type: `kind: "full"`. */
  note?: string
}

const field = (name: string, type: string, optional = false): Field => ({name, type, optional})

export const specVersion = '3.18'

export const specTypes: ReadonlyMap<string, SpecType> = new Map<string, SpecType>([
  [
    'DocumentDiagnosticParams',
    {
      form: 'interface',
      fields: [
        field('textDocument', 'TextDocumentIdentifier'),
        field('identifier', 'string', true),
        field('previousResultId', 'string', true),
        field('workDoneToken', 'ProgressToken', true),
        field('partialResultToken', 'ProgressToken', true),
      ],
    },
  ],
  ['DocumentDiagnosticReport', {form: 'union', cases: ['RelatedFullDocumentDiagnosticReport', 'RelatedUnchangedDocumentDiagnosticReport']}],
  [
    'RelatedFullDocumentDiagnosticReport',
    {
      form: 'interface',
      fields: [
        field('kind', '"full"'),
        field('resultId', 'string', true),
        field('items', 'Diagnostic[]'),
        field('relatedDocuments', '{[uri: DocumentUri]: FullDocumentDiagnosticReport | UnchangedDocumentDiagnosticReport}', true),
      ],
    },
  ],
  [
    'RelatedUnchangedDocumentDiagnosticReport',
    {
      form: 'interface',
      fields: [
        field('kind', '"unchanged"'),
        field('resultId', 'string'),
        field('relatedDocuments', '{[uri: DocumentUri]: FullDocumentDiagnosticReport | UnchangedDocumentDiagnosticReport}', true),
      ],
    },
  ],
  [
    'Diagnostic',
    {
      form: 'interface',
      fields: [
        field('range', 'Range'),
        field('severity', 'DiagnosticSeverity', true),
        field('code', 'integer | string', true),
        field('codeDescription', 'CodeDescription', true),
        field('source', 'string', true),
        field('message', 'string'),
        field('tags', 'DiagnosticTag[]', true),
        field('relatedInformation', 'DiagnosticRelatedInformation[]', true),
        field('data', 'LSPAny', true),
      ],
    },
  ],
  ['TextDocumentIdentifier', {form: 'interface', fields: [field('uri', 'DocumentUri')]}],
  ['Range', {form: 'interface', fields: [field('start', 'Position'), field('end', 'Position')]}],
  ['Position', {form: 'interface', fields: [field('line', 'uinteger'), field('character', 'uinteger')]}],
  ['DiagnosticSeverity', {form: 'enum', values: ['Error = 1', 'Warning = 2', 'Information = 3', 'Hint = 4']}],
  ['DiagnosticTag', {form: 'enum', values: ['Unnecessary = 1', 'Deprecated = 2']}],
  ['CodeDescription', {form: 'interface', fields: [field('href', 'URI')]}],
  ['DiagnosticRelatedInformation', {form: 'interface', fields: [field('location', 'Location'), field('message', 'string')]}],
  ['Location', {form: 'interface', fields: [field('uri', 'DocumentUri'), field('range', 'Range')]}],
  [
    'PublishDiagnosticsParams',
    {
      form: 'interface',
      fields: [field('uri', 'DocumentUri'), field('version', 'integer', true), field('diagnostics', 'Diagnostic[]')],
    },
  ],
])

/** A union written out (`A | B`), or the specification's alias for it, as its member names in order. */
export function unionMembers(expression: string): string[] {
  const named = specTypes.get(expression.trim())
  if (named?.form === 'union' && named.cases) return named.cases
  return expression
    .split('|')
    .map(part => part.trim())
    .filter(Boolean)
}
