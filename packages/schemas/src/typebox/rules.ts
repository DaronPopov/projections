import {Type} from 'typebox'

/** A structural rules file (`.github/projections/<id>/rules.yaml`, format `projections.rules`). The CLI checks files itself, with line and column. */
export interface RulesFile {
  $schema?: string
  format: 'projections.rules'
  version: 0
  'recorded-with'?: {extractor: string; version: string}
  tokens?: {estimator: string | number; family?: string}
  selectors?: {entities?: Record<string, unknown>; relationships?: Record<string, unknown>}
  tables?: Record<string, unknown>
  rules: Record<string, unknown>[]
}

const text = {type: 'string', minLength: 1, pattern: '\\S'}
const description = {...text, description: 'What it is, in a sentence a reviewer reads.'}
const glob = {
  type: 'string',
  description: 'A glob: `*` matches any characters but `/`, `**` any characters. Nothing else is special.',
}
const globs = {description: 'A glob, or a list matching any of its globs.', oneOf: [glob, {type: 'array', minItems: 1, items: glob}]}
const kinds = {
  description: 'A kind, exactly; a list matches any of its kinds.',
  oneOf: [text, {type: 'array', minItems: 1, items: text}],
}
const cel = {type: 'string', minLength: 1, description: 'A CEL expression.'}
const fieldPath = {
  description: 'A field path: `id`, `kind`, or `data.` and the field, with `.name` per nested object.',
  type: 'string',
  pattern: '^(id|kind|data(\\.[^.]+)+)$',
}
const data = {
  description: 'Each named top-level `data` field: a string by glob, a number or Boolean exactly.',
  type: 'object',
  additionalProperties: {oneOf: [glob, {type: 'number'}, {type: 'boolean'}]},
}
const name = {type: 'string', minLength: 1, description: "A declared selector's name."}
const scalars = {type: 'array', minItems: 1, items: {type: ['string', 'number', 'boolean']}}
const reason = {
  ...text,
  description: 'Why the violation is acceptable, in a sentence a reviewer can judge. Required, and never empty.',
}
const id = {type: 'string', minLength: 1, description: 'An extraction ID.'}
const max = {type: 'integer', minimum: 1, description: "A budget: accepts up to this many of the rule's violations on the entry's subject."}
const message = {...cel, description: 'A CEL expression for the message, in place of the generated one.'}
const rule = (body: string, schema: object, exceptions?: object) => ({
  type: 'object',
  additionalProperties: false,
  required: ['id', 'description', 'enforcement', body],
  properties: {
    id: {type: 'string', pattern: '^[a-z0-9-]+$', description: "The rule's ID: lowercase letters, digits and hyphens."},
    description,
    enforcement: {
      description: '`required` fails the projection step on an unexcepted violation; `advisory` reports it as a warning.',
      enum: ['required', 'advisory'],
    },
    [body]: schema,
    ...(exceptions ? {exceptions: {type: 'array', items: exceptions}} : {}),
  },
})
const relationshipException = {
  description: 'Names a violation by its ends: `from` and `to` (or `from` alone, for a missing table row), or `from` with a `max` budget.',
  type: 'object',
  additionalProperties: false,
  required: ['from', 'reason'],
  not: {required: ['to', 'max']},
  properties: {
    from: id,
    to: id,
    max,
    via: {$ref: '#/$defs/relationshipRef', description: 'A relationship selector every relationship of the violation must match.'},
    reason,
  },
}

/**
 * The structural rules file format, published at `https://schemas.projections.githubnext.com/rules/v0.json`. The
 * schema gives each body its own exception keys, so an editor flags a `to` under a `values` rule as you type.
 */
export const RulesFileSchema = Type.Unsafe<RulesFile>({
  description:
    'Structural rules for one projection, in `rules.yaml` in the projection folder, beside its definition (`.github/projections/<id>/rules.yaml`; the deprecated flat layout reads `<id>.rules.yaml`): ' +
    'named selectors and tables, and rules that judge one extraction, each with its recorded exceptions. The projection step enforces them, and `projections enforce` runs them locally. See docs/contracts/structural-rules.md.',
  type: 'object',
  additionalProperties: false,
  required: ['format', 'version', 'rules'],
  properties: {
    $schema: {type: 'string', description: 'Editors: `# yaml-language-server: $schema=<url>` at the top of the file works too.'},
    format: {const: 'projections.rules'},
    version: {const: 0},
    'recorded-with': {
      description:
        "The extractor and identity version the exceptions were recorded against, which `projections enforce --record` keeps current, and adds when it writes IDs (an added or moved entry). When an extraction's differ, its IDs may name other items: observed violations are still enforced, but no exception is found stale or loose until they are re-recorded.",
      type: 'object',
      additionalProperties: false,
      required: ['extractor', 'version'],
      properties: {extractor: text, version: text},
    },
    tokens: {
      description:
        "The token estimator `tokens()` estimates with: a version (which never changes, so neither do the file's estimates) and optionally a family, the version's default (`typical`) when omitted. Without it, an expression that calls `tokens()` doesn't load.",
      type: 'object',
      additionalProperties: false,
      required: ['estimator'],
      properties: {
        estimator: {
          description: 'The token estimator version, such as `1`.',
          oneOf: [
            {type: 'string', pattern: '^[1-9][0-9]*$'},
            {type: 'integer', minimum: 1},
          ],
        },
        family: {type: 'string', pattern: '^[a-z][a-z0-9-]*$', description: 'The tokenizer family, such as `claude` or `o200k`.'},
      },
    },
    selectors: {
      type: 'object',
      additionalProperties: false,
      properties: {
        entities: {type: 'object', additionalProperties: {$ref: '#/$defs/namedEntitySelector'}},
        relationships: {type: 'object', additionalProperties: {$ref: '#/$defs/namedRelationshipSelector'}},
      },
    },
    tables: {type: 'object', additionalProperties: {$ref: '#/$defs/table'}},
    rules: {type: 'array', items: {$ref: '#/$defs/rule'}},
  },
  $defs: {
    entitySelector: {
      description: 'Matches an entity when every field it gives matches.',
      type: 'object',
      additionalProperties: false,
      properties: {
        kind: kinds,
        name: {...globs, description: '`data.name`, by glob.'},
        path: {...globs, description: '`data.path`, by glob.'},
        id: {...globs, description: "The entity's ID, by glob."},
        data,
        in: {...name, description: 'An entity the named selector also matches.'},
        not: {$ref: '#/$defs/entityRef', description: 'An entity this selector does not match.'},
        where: {...cel, description: 'A CEL predicate over `item`.'},
      },
    },
    namedEntitySelector: {
      type: 'object',
      additionalProperties: false,
      required: ['description'],
      properties: {
        description,
        kind: kinds,
        name: globs,
        path: globs,
        id: globs,
        data,
        in: name,
        not: {$ref: '#/$defs/entityRef'},
        where: cel,
      },
    },
    relationshipSelector: {
      description: 'Matches a relationship when every field it gives matches.',
      type: 'object',
      additionalProperties: false,
      properties: {
        kind: kinds,
        data,
        in: name,
        not: {$ref: '#/$defs/relationshipRef'},
        where: {...cel, description: 'A CEL predicate over `item`, `from` and `to`.'},
      },
    },
    namedRelationshipSelector: {
      type: 'object',
      additionalProperties: false,
      required: ['description'],
      properties: {
        description,
        kind: kinds,
        data,
        in: name,
        not: {$ref: '#/$defs/relationshipRef'},
        where: cel,
      },
    },
    entityRef: {oneOf: [name, {$ref: '#/$defs/entitySelector'}]},
    relationshipRef: {oneOf: [name, {$ref: '#/$defs/relationshipSelector'}]},
    selection: {
      description: 'Relationships chosen by their ends (`from`, `to`) and themselves (`via`); each part is optional.',
      type: 'object',
      additionalProperties: false,
      properties: {from: {$ref: '#/$defs/entityRef'}, to: {$ref: '#/$defs/entityRef'}, via: {$ref: '#/$defs/relationshipRef'}},
    },
    table: {
      type: 'object',
      additionalProperties: false,
      required: ['description', 'key', 'columns', 'rows'],
      properties: {
        description,
        key: {...fieldPath, description: "The field path rows are matched on; each row's `key` is a glob over it."},
        precedence: {
          const: 'first',
          description: 'The first matching row applies, so rows may overlap; a row an earlier one covers is still an error.',
        },
        columns: {type: 'array', items: text},
        rows: {
          type: 'array',
          items: {
            type: 'object',
            required: ['key'],
            properties: {key: glob},
            additionalProperties: {oneOf: [glob, {type: 'array', items: glob}]},
          },
        },
      },
    },
    lookup: {
      description: "The source entity's row of a table: the union of the named columns' globs, over the table's key.",
      type: 'object',
      additionalProperties: false,
      required: ['table', 'columns', 'missing'],
      properties: {
        table: text,
        columns: {type: 'array', minItems: 1, items: text},
        missing: {
          description: '`violation` makes an entity with no row one violation; `skip` puts it outside the rule.',
          enum: ['violation', 'skip'],
        },
      },
    },
    rule: {
      oneOf: [
        {$ref: '#/$defs/neverRule'},
        {$ref: '#/$defs/onlyRule'},
        {$ref: '#/$defs/valuesRule'},
        {$ref: '#/$defs/mustRule'},
        {$ref: '#/$defs/noCyclesRule'},
        {$ref: '#/$defs/sameValueRule'},
      ],
    },
    neverRule: {
      ...rule(
        'never',
        {
          description: 'No selected relationship exists (`reach: direct`), or no path of them (`reach: transitive`).',
          type: 'object',
          additionalProperties: false,
          required: ['select', 'reach'],
          properties: {select: {$ref: '#/$defs/selection'}, reach: {enum: ['direct', 'transitive']}, message},
        },
        relationshipException,
      ),
      if: {properties: {never: {type: 'object', properties: {reach: {const: 'transitive'}}}}},
      then: {not: {required: ['exceptions']}},
    },
    onlyRule: rule(
      'only',
      {
        description: 'Every relationship in `scope` matches one of the `allow`ed forms.',
        type: 'object',
        additionalProperties: false,
        required: ['scope', 'allow'],
        properties: {
          scope: {$ref: '#/$defs/selection'},
          allow: {
            type: 'array',
            minItems: 1,
            items: {
              type: 'object',
              additionalProperties: false,
              minProperties: 1,
              properties: {
                to: {oneOf: [{$ref: '#/$defs/lookup'}, {$ref: '#/$defs/entityRef'}]},
                via: {$ref: '#/$defs/relationshipRef'},
              },
            },
          },
          message,
        },
      },
      relationshipException,
    ),
    valuesRule: rule(
      'values',
      {
        description: 'A list field contains none of (`none-of`), or only (`subset-of`), the listed values.',
        type: 'object',
        additionalProperties: false,
        required: ['select', 'field'],
        oneOf: [{required: ['none-of']}, {required: ['subset-of']}],
        properties: {
          select: {$ref: '#/$defs/entityRef'},
          field: fieldPath,
          'none-of': scalars,
          'subset-of': scalars,
          message,
        },
      },
      {
        type: 'object',
        additionalProperties: false,
        required: ['entity', 'field', 'reason'],
        oneOf: [{required: ['value']}, {required: ['max']}],
        properties: {entity: id, field: fieldPath, value: {type: ['string', 'number', 'boolean']}, max, reason},
      },
    ),
    mustRule: rule(
      'must',
      {
        description: 'A CEL expression holds for each selected entity, or each relationship of a selection.',
        type: 'object',
        additionalProperties: false,
        required: ['select', 'expression', 'message'],
        properties: {
          select: {oneOf: [{$ref: '#/$defs/selection'}, {$ref: '#/$defs/entityRef'}]},
          expression: cel,
          message: {...cel, description: 'A CEL expression for the message; required, since there is no fixed vocabulary.'},
        },
      },
      {
        oneOf: [
          {type: 'object', additionalProperties: false, required: ['entity', 'reason'], properties: {entity: id, reason}},
          relationshipException,
        ],
      },
    ),
    noCyclesRule: rule(
      'no-cycles',
      {
        description: 'The selected relationships form no cycle; each strongly connected component is one violation.',
        type: 'object',
        additionalProperties: false,
        required: ['select'],
        properties: {select: {$ref: '#/$defs/selection'}, message},
      },
      {
        type: 'object',
        additionalProperties: false,
        required: ['members', 'reason'],
        properties: {members: {type: 'array', minItems: 1, items: id}, reason},
      },
    ),
    sameValueRule: rule(
      'same-value',
      {
        description: 'The selected entities agree on one value of a field.',
        type: 'object',
        additionalProperties: false,
        required: ['select', 'field'],
        properties: {select: {$ref: '#/$defs/entityRef'}, field: fieldPath, message},
      },
      {
        type: 'object',
        additionalProperties: false,
        required: ['field', 'value', 'reason'],
        properties: {field: fieldPath, value: {type: 'array', minItems: 2}, reason},
      },
    ),
  },
} as const)
