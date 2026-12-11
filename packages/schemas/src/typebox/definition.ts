import Type from 'typebox'
import {kindColors, maxConfigurationGlobs, maxPathLength} from '../constants.js'
import {Data} from './extraction.js'
import {Closed, define, Dictionary, MaxTimeoutMs} from './support.js'

const document = 'definition'

/**
 * A projection, extractor or renderer ID: 1 to 100 ASCII letters, digits, `.`, `_` and `-`, starting with a letter or
 * digit, so it is safe as a file name; the definition schema's `$defs/identifier`.
 */
export const Identifier = define(document, 'identifier', Type.String({pattern: '^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$'}))
/**
 * A path relative to the definition's project, of 1 to 1024 characters, `/`-separated: no leading, trailing or doubled
 * `/`, no backslash, control character, `?`, `#` or `:`, and no `.` or `..` segment except leading `..` segments, which
 * name something outside a nested project (never outside the repository). The definition schema's `$defs/path`.
 */
export const RepositoryPath = define(
  document,
  'path',
  Type.String({
    minLength: 1,
    maxLength: 1024,
    description:
      "Relative to the definition's project (the directory holding its `.github/projections` or `.projections`); leading `../` segments leave a nested project.",
    pattern:
      '^(?:\\.\\.(?:/\\.\\.)*|(?:\\.\\./)*(?!\\.{1,2}(?:/|$))(?!.*/\\.{1,2}(?:/|$))(?!.*//)(?!.*/$)(?!.*[\\\\\\u0000-\\u001f\\u007f])[^/?#:][^?#:]*)$',
  }),
)
const Sources = define(document, 'sources', Type.Array(RepositoryPath, {maxItems: 256, uniqueItems: true}))
const NonEmpty = Type.String({minLength: 1})

/** The JSON Schema of `DefaultComparatorOptions`, the definition schema's `$defs/defaultComparatorOptions`. */
export const DefaultComparatorOptionsSchema = define(
  document,
  'defaultComparatorOptions',
  Closed({
    order: Type.Optional(
      Closed({
        by: Type.Unsafe<'dependents' | `data.${string}`>(Type.String({pattern: '^(?:dependents|data\\..+)$'})),
        direction: Type.Optional(Type.Enum(['ascending', 'descending'])),
      }),
    ),
  }),
)

/**
 * The JSON Schema of one of a command extractor's `upstream` entries, the definition schema's `$defs/upstream`: a
 * built-in extractor ID and its `inputs`.
 */
export const UpstreamExtractorSchema = define(
  document,
  'upstream',
  Closed(
    {
      extractor: Identifier,
      inputs: Type.Optional(Data),
    },
    {description: 'A built-in extractor, with its inputs, whose extraction of the same revision the command receives.'},
  ),
)

/**
 * The JSON Schema of a `CommandExtractor`: a `command` of 1 to 256 arguments without NUL, the first nonempty; what it
 * `access`es; up to 256 `sources`; and 1 to 8 `upstream` extractions.
 */
export const CommandExtractorSchema = Closed({
  command: Type.Array(Type.String({pattern: '^[^\\u0000]*$'}), {
    minItems: 1,
    maxItems: 256,
    prefixItems: [{type: 'string', minLength: 1, pattern: '^[^\\u0000]+$'}],
  }),
  access: Type.Optional(
    Type.Enum(['files', 'checkout'], {
      description:
        "What the command reads of the revision. `files`: only its files, so another commit is a temporary copy with nothing prepared, and the environment's prepare steps never run for it. `checkout` (the default): it may read what they install or generate, so another commit is extracted in a workspace they prepare.",
    }),
  ),
  sources: Type.Optional(Sources),
  upstream: Type.Optional(
    Dictionary(UpstreamExtractorSchema, {
      description:
        "Built-in extractions the command builds on, by name. The runner extracts each from the examined revision first, with the definition's scope and timeout, and passes them in the request's `upstream`, keyed by the same names.",
      minProperties: 1,
      maxProperties: 8,
      propertyNames: {pattern: '^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$'},
    }),
  ),
})
/** The JSON Schema of a `DefaultComparator`, `{options?}`. */
export const DefaultComparatorSchema = Closed(
  {options: Type.Optional(DefaultComparatorOptionsSchema)},
  {description: 'The default comparator, with its options. An object without `file` is always the default comparator.'},
)
/**
 * A comparator file's path, a `RepositoryPath` (relative to the project) named `comparator.yaml` or ending in
 * `.comparator.yaml` (or `.yml`); the definition schema's `$defs/comparatorFile`.
 */
export const ComparatorFilePath = define(
  document,
  'comparatorFile',
  Type.Unsafe<string>({
    description:
      "A comparator file (`comparator.yaml` in the projection's folder, `.github/projections/<id>/comparator.yaml`, or any `<name>.comparator.yaml`; or `.yml`), relative to the definition's project: the custom comparator, run sandboxed over the default comparator.",
    allOf: [RepositoryPath, {type: 'string', pattern: '(?:^|[/.])comparator\\.ya?ml$'}],
  }),
)
/** The JSON Schema of a `CustomComparator`, `{file, sources?, options?}`. */
export const CustomComparatorSchema = Closed(
  {
    file: ComparatorFilePath,
    sources: Type.Optional(Sources),
    options: Type.Optional(Data),
  },
  {description: 'A custom comparator: its comparator file, with options it reads as `options` and any other files it depends on.'},
)
/** The JSON Schema of a `RendererBundle`, `{bundle, sources?}`. */
export const RendererBundleSchema = Closed({bundle: RepositoryPath, sources: Type.Optional(Sources)})
/** A definition's `renderer`, a built-in renderer ID or `RendererBundle`; the definition schema's `$defs/renderer`. */
export const RendererReference = define(document, 'renderer', Type.Union([Identifier, RendererBundleSchema]))
/** A definition's `execution.reproducibility`, a `Reproducibility`; the definition schema's `$defs/reproducibility`. */
export const ReproducibilityLevel = define(
  document,
  'reproducibility',
  Type.Enum(['hermetic', 'pinned-toolchain', 'local', 'unknown', 'external']),
)

/**
 * A definition's `execution.determinism`, `pure`, `environmental` or `observed`, which decides how its extractions are
 * cached and reused; the definition schema's `$defs/determinism`.
 */
export const DeterminismClass = define(
  document,
  'determinism',
  Type.Enum(['pure', 'environmental', 'observed'], {
    description:
      "How reproducible the extraction is, like a test's, declared and never enforced: `pure`, a function of the revision's files (cached by tree, and a rerun must match); `environmental`, the files plus the toolchain and dependencies (cached only within one environment; the default for custom extractors); `observed`, live or varying data such as timings or coverage (never reused silently).",
  }),
)

const KindNounText = Type.String({minLength: 1, maxLength: 64, pattern: '\\S'})

/** The JSON Schema of a `KindPresentation`, the definition schema's `$defs/kindPresentation`. */
export const KindPresentationSchema = define(
  document,
  'kindPresentation',
  Closed(
    {
      color: Type.Optional(
        Type.Enum([...kindColors], {
          description:
            'The color its items take where a renderer colors by kind: a meaning (`danger`, `warning`, `success`, `info`, `neutral`) or a categorical hue. Renderers paint it with theme tokens.',
        }),
      ),
      noun: Type.Optional(
        Closed(
          {singular: KindNounText, plural: KindNounText},
          {description: 'The words for one item and for any other count, such as `{"singular": "hidden key", "plural": "hidden keys"}`.'},
        ),
      ),
    },
    {description: 'How viewers present one extraction kind.'},
  ),
)

/**
 * The JSON Schema of `presentation.kinds`, the definition schema's `$defs/kinds`: up to 64 `KindPresentation`s keyed
 * by kind.
 */
export const KindsSchema = define(
  document,
  'kinds',
  Dictionary(KindPresentationSchema, {
    description:
      "How viewers present extraction kinds, keyed by kind: a color for renderers that color items by kind, and the summary bar's noun. A kind's key also names the flag of that name (`data.flags`) where a renderer draws flags.",
    maxProperties: 64,
    propertyNames: {minLength: 1, maxLength: 256},
  }),
)

/** The JSON Schema of `PresentationSettings`, the definition schema's `$defs/presentation`. */
export const PresentationSettingsSchema = define(
  document,
  'presentation',
  Closed(
    {
      highlighting: Type.Optional(
        Type.Enum(['animated', 'on', 'off'], {description: 'Change highlighting: fading with the transition, always, or off.'}),
      ),
      changesOnly: Type.Optional(Type.Boolean({description: 'Show only changed items.'})),
      mode: Type.Optional(
        Type.Enum(['animated', 'side-by-side', 'swipe', 'diff'], {
          description: 'Initial comparison mode; hosts use it only when the renderer supports it.',
        }),
      ),
      durationMs: Type.Optional(
        Type.Integer({
          description: 'Playback duration from before to after at 1× speed, in milliseconds. Omitted, it scales with the number of steps.',
          minimum: 500,
          maximum: 120_000,
        }),
      ),
      rendererOptions: Type.Optional(
        Dictionary(Type.Union([Type.String(), Type.Number(), Type.Boolean()]), {
          description:
            "Initial values of the renderer's declared controls, keyed by control ID. Hosts ignore unknown IDs and invalid values, with a notice.",
          maxProperties: 32,
          propertyNames: {pattern: '^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$'},
        }),
      ),
      kinds: Type.Optional(KindsSchema),
      versionAttributes: Type.Optional(
        Type.Array(Type.String({minLength: 1, maxLength: 64}), {
          minItems: 1,
          maxItems: 16,
          uniqueItems: true,
          description:
            'The data attributes of entities and relationships that hold only versions, such as `["version"]` for a dependency graph. When a sweep (`projections explore --sweep`) ranks projections, a change that only moved the versions in these attributes counts as version-only, not as a change. Omitted, no change is version-only. Extractions, comparisons and pictures ignore it.',
        }),
      ),
    },
    {description: 'Initial host and renderer settings for viewers, and how a sweep ranks the projection. Viewers can still change them.'},
  ),
)

/** The JSON Schema of `TokenSettings`, the definition schema's `$defs/tokens`. */
export const TokenSettingsSchema = define(
  document,
  'tokens',
  Closed(
    {
      estimator: Type.String({
        pattern: '^[1-9][0-9]*$',
        description:
          'The token estimator version, such as `"1"`. A version never changes, so estimates made with it reproduce in every release; upgrading is changing it here.',
      }),
      family: Type.Optional(
        Type.String({
          pattern: '^[a-z][a-z0-9-]*$',
          description: "The tokenizer family to estimate for, such as `claude` or `o200k`. Omitted, the version's default, `typical`.",
        }),
      ),
    },
    {
      description:
        "How the extractor estimates tokens, when it does (docs/guides/token-estimates.md): which estimator version, never an implicit latest, and which family. The SDKs' token helpers read it from the request's definition, and it's part of the definition digest, so changing it reads as a definition change.",
    },
  ),
)

/**
 * A definition's `configuration`: globs, relative to the definition's project, naming the repository files that shape
 * what the extractor produces without being what it describes; the definition schema's `$defs/configuration`.
 */
export const ConfigurationGlobs = define(
  document,
  'configuration',
  Type.Array(
    Type.String({
      minLength: 1,
      maxLength: maxPathLength,
      pattern: '^(?:\\.\\./)*(?!/)(?!.*\\\\)(?!.*//)(?!.*/$)(?!(?:.*/)?\\.\\.?(?:/|$))[^\\u0000]+$',
    }),
    {
      minItems: 1,
      maxItems: maxConfigurationGlobs,
      uniqueItems: true,
      description:
        "Globs, relative to the definition's project, naming the repository files that configure what the extractor produces rather than being what it describes, such as an OpenRewrite recipe (`rewrite.yml`) or a `tsconfig.json`: `*` within a path segment, `**` across them. " +
        "Each extraction records the SHA-256 of every file they match at its revision (`provenance.configuration`), so a comparison whose two sides' configuration differs says so: its changes may come from the configuration rather than the code. " +
        "Added to a built-in extractor's own (`projections extractor list --json` shows each one's `configuration`). Never limits what the extractor reads, and extractions, comparisons and the definition digest ignore it.",
    },
  ),
)

/**
 * The JSON Schema of a `Definition`, the root of the published `definition/v0.json`: `id`, `extractor` and `renderer`
 * required, the rest optional, unknown fields rejected.
 */
export const DefinitionSchema = define(
  document,
  undefined,
  Closed(
    {
      $schema: Type.Optional(
        Type.String({
          description:
            "This schema's URL, `https://schemas.projections.githubnext.com/definition/v0.json`, so editors validate the definition. Projections ignores it: extractions, comparisons and the definition digest don't record it.",
        }),
      ),
      id: Identifier,
      title: Type.Optional(NonEmpty),
      description: Type.Optional(NonEmpty),
      extractor: Type.Union([NonEmpty, CommandExtractorSchema]),
      comparator: Type.Optional(
        Type.Union([ComparatorFilePath, CustomComparatorSchema, DefaultComparatorSchema], {
          description:
            'How changes are matched, explained and ordered. A string or an object with `file` names a custom comparator file (`comparator.yaml` or `<name>.comparator.yaml`); an object without `file` is the default comparator, with its options. Omitted, the default comparator with no options.',
        }),
      ),
      renderer: RendererReference,
      inputs: Type.Optional(Data),
      correspondence: Type.Optional(Dictionary(Type.Array(NonEmpty, {minItems: 1, uniqueItems: true}), {propertyNames: {minLength: 1}})),
      execution: Type.Optional(
        Closed({
          timeoutMs: Type.Optional(Type.Integer({minimum: 1, maximum: MaxTimeoutMs})),
          maxOutputBytes: Type.Optional(
            Type.Integer({
              minimum: 1,
              maximum: 134_217_728,
              description:
                'The most the extractor may write to stdout, the extraction, in bytes: 64 MiB (67108864) by default, at most 128 MiB (134217728).',
            }),
          ),
          maxEntities: Type.Optional(
            Type.Integer({
              minimum: 1,
              maximum: 250_000,
              description: 'The most entities the extraction may hold: 50,000 by default, at most 250,000.',
            }),
          ),
          environment: Type.Optional(Type.Array(Type.String({pattern: '^[A-Za-z_][A-Za-z0-9_]*$'}), {uniqueItems: true})),
          network: Type.Optional(Type.Boolean()),
          reproducibility: Type.Optional(ReproducibilityLevel),
          determinism: Type.Optional(DeterminismClass),
          scope: Type.Optional(
            Type.Array(Type.String({minLength: 1, maxLength: 1024, pattern: '^[^/\\\\]([^\\\\]*[^/\\\\])?/?$'}), {
              minItems: 1,
              maxItems: 100,
              description:
                'Files, directories and globs the extractor reads, relative to the definition’s project, such as `["package.json", "adapters/*/package.json", "**/build.gradle.kts"]`: ' +
                '`*` within a path segment, `**` across them, and a directory (or one a glob matches) holds everything in it. ' +
                'Each revision’s own files resolve the globs, so a matching file or directory added later is in scope. ' +
                '`.` is the project itself, and leading `../` segments widen a nested project’s scope beyond it. ' +
                'Optional and enforced where reads are mediated; the default is the whole repository, or a nested project’s own directory.',
            }),
          ),
          buildOutputs: Type.Optional(
            Type.Array(
              Type.String({
                minLength: 1,
                maxLength: 1024,
                pattern: '^(?!/)(?!.*\\\\)(?!.*//)(?!(?:.*/)?\\.\\.?(?:/|$))[^\\u0000]+$',
              }),
              {
                minItems: 1,
                maxItems: 50,
                uniqueItems: true,
                description:
                  "Globs, relative to the definition's project, naming files an earlier build step produces rather than files the repository tracks, such as `target/rewrite/datatables/**/*.csv`. " +
                  "Extracted in place, they're read from disk even when Git ignores them; elsewhere they're only there when the environment's prepare steps produce them. " +
                  'When a glob matches no file, the extraction fails as unavailable instead of describing a revision without them.',
              },
            ),
          ),
          prepare: Type.Optional(
            Type.Array(Type.String({pattern: '^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$'}), {
              maxItems: 50,
              uniqueItems: true,
              description:
                "The IDs of the environment's prepare steps the extractor needs before it reads another revision, run in the environment's order; `[]` runs none (the runner may still install a commit's Node packages). Omitted, every step runs. A step it names that a revision's environment doesn't declare is passed over.",
            }),
          ),
        }),
      ),
      relevance: Type.Optional(
        Type.Array(
          Type.String({
            minLength: 1,
            maxLength: 1024,
            pattern: '^(?:\\.\\./)*(?!/)(?!.*\\\\)(?!.*//)(?!.*/$)(?!(?:.*/)?\\.\\.?(?:/|$))[^\\u0000]+$',
          }),
          {
            minItems: 1,
            maxItems: 100,
            uniqueItems: true,
            description:
              'Globs, relative to the definition\'s project, naming the files whose changes may change what it shows, such as `["db/schema.rb", "config/routes.rb"]`: `*` within a path segment, `**` across them, and a directory holds everything in it. Leading `../` segments reach beyond a nested project. ' +
              'Soft hints, never a boundary: they never limit what the extractor reads, an extraction never fails because they are wrong, and CI never skips extracting because of them. ' +
              'A sweep (`projections explore --sweep`) samples the changes that touch them, and a few that touch none of them, so a hint that misses files the projection reads shows. ' +
              'They steer a sweep even when `execution.scope` is set: the scope is what the extractor may read, these are where its changes usually come from, ' +
              'and the changes sampled outside them are drawn from those the scope can see. ' +
              "Omitted, a projection with a scope is sampled by its scope, a built-in extractor's default for its inputs applies (`projections extractor list --json` shows each one's `relevance`), and a custom extractor may read any file. " +
              'Extractions, comparisons and their definition digest ignore it.',
          },
        ),
      ),
      configuration: Type.Optional(ConfigurationGlobs),
      tokens: Type.Optional(TokenSettingsSchema),
      presentation: Type.Optional(PresentationSettingsSchema),
    },
    {description: 'A projection: an extractor, an optional comparator and a renderer, with their configuration.'},
  ),
)
