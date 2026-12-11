import {Type} from 'typebox'
import {define} from './support.js'

/** A structural rules test file (`.github/projections/<id>/rules.test.yaml`, format `projections.rule-tests`). */
export interface RuleTests {
  $schema?: string
  format: 'projections.rule-tests'
  version: 0
  cases: {
    name: string
    rules?: string[]
    extraction: Record<string, unknown>
    completeness?: Record<string, unknown>
    expect: Record<
      string,
      {outcome: 'pass' | 'violation' | 'inconclusive' | 'error'; selected?: number; violations?: Record<string, unknown>[]}
    >
  }[]
}

/** What enforcing a projection's rules found, beside its extraction (format `projections.verification`). */
export interface Verification {
  format: 'projections.verification'
  version: 0
  projection: string
  revision: string | null
  extraction: {digest: string | null; inputs: Record<string, unknown>; canonicalInputs: boolean; completenessDeclared: boolean}
  rules: {path: string; digest: string}
  exceptions: {
    current: boolean
    recordedWith: {extractor: string; version: string} | null
    extractor: {extractor: string; version: string} | null
    message?: string
  }
  selectors: Record<
    string,
    {
      collection: 'entities' | 'relationships'
      description: string
      matched?: number
      unmatchedGlobs: {field: string; glob: string}[]
      error?: string
    }
  >
  enforcement: 'pass' | 'warn' | 'fail'
  results: VerificationResult[]
}

/** One rule's result: what it found (`outcome`) and what that means in CI (`enforcement`). */
export interface VerificationResult {
  rule: string
  description: string
  body: 'never' | 'only' | 'values' | 'must' | 'no-cycles' | 'same-value'
  level: 'required' | 'advisory'
  outcome: 'pass' | 'violation' | 'inconclusive' | 'error'
  coverage: 'complete' | 'partial'
  missing?: string[]
  selected: number
  inconclusive?: number
  violations: VerificationViolation[]
  enforcement: 'pass' | 'warn' | 'fail'
  excepted: number
  unexcepted: number
  staleExceptions: string[]
  looseExceptions: string[]
  movedExceptions: {exception: string; renames: Record<string, string>}[]
  pointer: string
  takesExceptions: boolean
  error?: string
}

/** A violation: the keys of its rule's body, a message and evidence, and the exception that accepted or rejected it. */
export interface VerificationViolation {
  from?: string
  to?: string
  entity?: string
  field?: string
  value?: unknown
  members?: string[]
  message: string
  evidence: {entities: string[]; relationships: string[]}
  location?: {path: string; line?: number}
  exception?: string
  reason?: string
  rejectedBy?: {exception: string; why: string}
}

const text = {type: 'string', minLength: 1, pattern: '\\S'}
const outcome = {enum: ['pass', 'violation', 'inconclusive', 'error']}
const status = {enum: ['complete', 'partial', 'unknown']}
const completeness = {
  description:
    "What the case's extraction declares complete, per entity and relationship kind and per `data` field; anything it doesn't name is complete.",
  type: 'object',
  additionalProperties: false,
  properties: {
    entities: {$ref: '#/$defs/kinds'},
    relationships: {$ref: '#/$defs/kinds'},
  },
}

/** The structural rules test format, published at `https://schemas.projections.githubnext.com/rule-tests/v0.json`. */
export const RuleTestsSchema = Type.Unsafe<RuleTests>({
  description:
    "Tests for a projection's structural rules, in `rules.test.yaml` beside `rules.yaml` in the projection's folder (the deprecated flat layout's `<id>.rules.test.yaml` beside `<id>.rules.yaml`). " +
    "Each case gives one extraction and what each rule must find in it, without the rules' exceptions. Across its cases, every rule must report a violation and have a conforming witness. `projections check` runs them.",
  type: 'object',
  additionalProperties: false,
  required: ['format', 'version', 'cases'],
  properties: {
    $schema: {type: 'string'},
    format: {const: 'projections.rule-tests'},
    version: {const: 0},
    cases: {type: 'array', items: {$ref: '#/$defs/case'}},
  },
  $defs: {
    case: {
      type: 'object',
      additionalProperties: false,
      required: ['name', 'extraction', 'expect'],
      properties: {
        name: text,
        rules: {description: 'The rules the case is about; all of them when absent.', type: 'array', items: text},
        extraction: {description: 'One extraction, inline; it states its schema.', type: 'object'},
        completeness,
        expect: {
          description: 'Each rule of the case, by ID: its outcome, optionally how many items it judged, and every violation by its keys.',
          type: 'object',
          additionalProperties: {
            type: 'object',
            additionalProperties: false,
            required: ['outcome'],
            properties: {
              outcome,
              selected: {type: 'integer', minimum: 0},
              violations: {type: 'array', items: {type: 'object'}},
            },
          },
        },
      },
    },
    kinds: {
      type: 'object',
      additionalProperties: {
        oneOf: [
          status,
          {
            type: 'object',
            additionalProperties: false,
            properties: {status, fields: {type: 'object', propertyNames: {pattern: '^data\\.'}, additionalProperties: status}},
          },
        ],
      },
    },
  },
} as const)

const pointer = {type: 'string', description: 'A JSON pointer into the rules file at the same revision.'}

/** The verification document, published at `https://schemas.projections.githubnext.com/verification/v0.json`. */
export const VerificationSchema = define(
  'verification',
  undefined,
  Type.Unsafe<Verification>({
    description:
      "What enforcing a projection's structural rules found in one extraction, written beside it: each rule's outcome (what it found) and enforcement (what that means in CI, once its level and exceptions apply), with every violation's keys, message and evidence. Everything comes from one commit: its extraction and the rules file read from it.",
    type: 'object',
    additionalProperties: false,
    required: ['format', 'version', 'projection', 'revision', 'extraction', 'rules', 'exceptions', 'selectors', 'enforcement', 'results'],
    properties: {
      format: {const: 'projections.verification'},
      version: {const: 0},
      projection: text,
      revision: {type: ['string', 'null'], description: 'The commit projected, or null for the working tree.'},
      extraction: {
        type: 'object',
        additionalProperties: false,
        required: ['digest', 'inputs', 'canonicalInputs', 'completenessDeclared'],
        properties: {
          digest: {type: ['string', 'null']},
          inputs: {type: 'object', description: 'The extraction inputs the verdict holds for.'},
          canonicalInputs: {
            type: 'boolean',
            description: "Whether the extraction used the definition's declared inputs; only then can an exception be stale or loose.",
          },
          completenessDeclared: {
            type: 'boolean',
            description:
              'Whether the extraction declares its completeness; without a declaration, every kind and field counts as complete.',
          },
        },
      },
      rules: {
        type: 'object',
        additionalProperties: false,
        required: ['path', 'digest'],
        properties: {path: text, digest: text},
      },
      exceptions: {
        description:
          "Whether the rules file's exceptions were recorded against the extractor and identity version that made this extraction. When not, its IDs may name other items: observed violations are enforced, but no exception is found stale or loose, and the document warns.",
        type: 'object',
        additionalProperties: false,
        required: ['current', 'recordedWith', 'extractor'],
        properties: {
          current: {type: 'boolean'},
          recordedWith: {oneOf: [{type: 'null'}, {$ref: '#/$defs/recorded'}]},
          extractor: {oneOf: [{type: 'null'}, {$ref: '#/$defs/recorded'}]},
          message: {type: 'string'},
        },
      },
      selectors: {
        description: 'How many items each named selector matched, and each of its globs that matched nothing.',
        type: 'object',
        additionalProperties: {
          type: 'object',
          additionalProperties: false,
          required: ['collection', 'description', 'unmatchedGlobs'],
          properties: {
            collection: {enum: ['entities', 'relationships']},
            description: {type: 'string'},
            matched: {type: 'integer', minimum: 0},
            unmatchedGlobs: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                required: ['field', 'glob'],
                properties: {field: text, glob: {type: 'string'}},
              },
            },
            error: {type: 'string'},
          },
        },
      },
      enforcement: {
        description: '`fail` when any rule fails or errs, `warn` when any warns, `pass` otherwise.',
        enum: ['pass', 'warn', 'fail'],
      },
      results: {type: 'array', items: {$ref: '#/$defs/result'}},
    },
    $defs: {
      recorded: {
        type: 'object',
        additionalProperties: false,
        required: ['extractor', 'version'],
        properties: {extractor: text, version: text},
      },
      result: {
        type: 'object',
        additionalProperties: false,
        required: [
          'rule',
          'description',
          'body',
          'level',
          'outcome',
          'coverage',
          'selected',
          'violations',
          'enforcement',
          'excepted',
          'unexcepted',
          'staleExceptions',
          'looseExceptions',
          'movedExceptions',
          'pointer',
          'takesExceptions',
        ],
        properties: {
          rule: text,
          description: {type: 'string'},
          body: {enum: ['never', 'only', 'values', 'must', 'no-cycles', 'same-value']},
          level: {enum: ['required', 'advisory']},
          outcome,
          coverage: {enum: ['complete', 'partial']},
          missing: {
            type: 'array',
            items: {type: 'string'},
            description: 'What the rule reads that the extraction does not declare complete.',
          },
          selected: {type: 'integer', minimum: 0, description: 'How many items the rule judged.'},
          inconclusive: {type: 'integer', minimum: 1, description: 'Items whose `must` failed on data not declared complete.'},
          violations: {type: 'array', items: {$ref: '#/$defs/violation'}},
          enforcement: {
            description:
              '`fail` for a required rule with an unexcepted violation, any stale or loose exception, or an error; `warn` for an advisory rule with an unexcepted violation, or an inconclusive rule; `pass` otherwise.',
            enum: ['pass', 'warn', 'fail'],
          },
          excepted: {type: 'integer', minimum: 0},
          unexcepted: {type: 'integer', minimum: 0},
          staleExceptions: {type: 'array', items: pointer, description: 'Entries that match no violation: remove them.'},
          looseExceptions: {type: 'array', items: pointer, description: 'Budgets above the violations they match: lower them.'},
          movedExceptions: {
            description:
              "Stale entries whose IDs the extraction declares renamed (an item's `previousIds`, which the definition's `correspondence` sets), and which then name a violation still there: `projections enforce --record` moves them, keeping their reasons.",
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['exception', 'renames'],
              properties: {exception: pointer, renames: {type: 'object', additionalProperties: {type: 'string'}}},
            },
          },
          pointer: {...pointer, description: 'The rule in the rules file.'},
          takesExceptions: {type: 'boolean', description: 'Whether the rule can record exceptions (`reach: transitive` cannot).'},
          error: {type: 'string', description: 'Why the rule could not be evaluated.'},
        },
      },
      violation: {
        type: 'object',
        additionalProperties: false,
        required: ['message', 'evidence'],
        properties: {
          from: text,
          to: text,
          entity: text,
          field: text,
          value: {},
          members: {type: 'array', items: text},
          message: text,
          evidence: {
            type: 'object',
            additionalProperties: false,
            required: ['entities', 'relationships'],
            properties: {entities: {type: 'array', items: text}, relationships: {type: 'array', items: text}},
          },
          location: {
            description:
              "Where the violation is in the code: the first file of the revision that its evidence's items cite (its relationships, then its entities), repository-relative with `/` and its symlinks followed, and the line when the extraction records one. Absent when they cite none; the violation is then at its rule in the rules file.",
            type: 'object',
            additionalProperties: false,
            required: ['path'],
            properties: {path: text, line: {type: 'integer', minimum: 1}},
          },
          exception: {...pointer, description: 'The entry that accepted the violation.'},
          reason: {type: 'string', description: "The accepting entry's reason."},
          rejectedBy: {
            description: 'The entry that matched the violation but did not accept it, and why.',
            type: 'object',
            additionalProperties: false,
            required: ['exception', 'why'],
            properties: {exception: pointer, why: text},
          },
        },
      },
    },
  } as const),
)
