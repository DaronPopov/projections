// The engine API over a transport: each operation is one request, and comparisons run the default comparator.
import type {
  AttributionSide,
  ComparisonAttribution,
  DefaultComparatorOptions,
  CanonicalExtraction,
  Comparison,
  ComparisonReview,
  DefinitionPairing,
  EngineRequest,
  EngineResponse,
  Extraction,
  Json,
  PairingSide,
  PresenceChange,
  PresenceSide,
  ProjectionEngine,
  Variation,
} from '@githubnext/projections-schemas'
import {decodeComparatorOutput} from './decoding.js'
import {encodeComparatorInput} from './encoding.js'
import {EngineError, type DefaultComparator} from './transport.js'

/** Only what pairing reads, so a pair of large extractions isn't sent to the engine whole; a missing field stays missing. */
function pairingSide(document: PairingSide): unknown {
  const side = document as Partial<PairingSide> | undefined
  const present = (value: Record<string, unknown>) => Object.fromEntries(Object.entries(value).filter(([, field]) => field !== undefined))
  return {
    projection: present({id: side?.projection?.id}),
    provenance: present({definition: side?.provenance?.definition, definitionDigest: side?.provenance?.definitionDigest}),
  }
}

/** Only what attribution reads: each side's extractor and configuration record; a missing field stays missing. */
function attributionSide(document: AttributionSide): unknown {
  const provenance = (document as Partial<AttributionSide> | undefined)?.provenance
  const side = {extractor: provenance?.extractor, configuration: provenance?.configuration}
  return {provenance: Object.fromEntries(Object.entries(side).filter(([, field]) => field !== undefined))}
}

/** Only what presence reads: an extraction's presence, missing inputs and at most one item of each collection. */
function presenceSide(extraction: PresenceSide): unknown {
  if (typeof extraction !== 'object' || (extraction as unknown) === null) return extraction
  const {presence, missingInputs, entities, relationships} = extraction
  // Presence reads only whether a collection has an item; one that isn't an array goes as it is, for the engine to report.
  const first = (items: unknown) => (Array.isArray(items) ? items.slice(0, 1) : items)
  const side = {presence, missingInputs, entities: first(entities), relationships: first(relationships)}
  return Object.fromEntries(Object.entries(side).filter(([, field]) => field !== undefined))
}

/**
 * Builds the `ProjectionEngine` API over one transport, which every factory (`createNativeEngine`, `createWasmEngine`,
 * `createWorkerEngine`) wraps. Each operation sends one `version: 0` request to `invoke`; a response with `ok: false`
 * rejects with an `EngineError` carrying its diagnostics. `compare` runs the default comparator from `load` on the
 * encoded extractions, then sends its output through `validate-comparison`, so a comparator result is never trusted
 * unchecked. `load` is called at most once, on the first `compare` or `defaultComparator`; a rejected load is cached
 * too.
 *
 * @param invoke - Sends one engine request and resolves to its response; transport failures should reject with
 *   `EngineTransportError`.
 * @param load - Loads the default comparator module that `compare` runs and whose digest `defaultComparator` reports.
 * @returns The engine API; every method returns a promise.
 *
 * @example
 * ```ts
 * const invoke = await createWasmTransport({})
 * const defaultComparator = await createComparatorTransport({})
 * const wasm = engine(
 *   request => Promise.resolve(decodeResponse(invoke(encode(request)))),
 *   () => Promise.resolve(defaultComparator),
 * )
 * const {digest} = await wasm.canonicalize(await wasm.decode(rawExtractionJson))
 * ```
 */
export function engine(
  invoke: (request: EngineRequest) => Promise<EngineResponse>,
  load: () => Promise<DefaultComparator>,
): ProjectionEngine {
  let loading: Promise<DefaultComparator> | undefined
  const comparator = () => (loading ??= load())
  async function result<T>(request: EngineRequest): Promise<T> {
    const response = await invoke(request)
    if (!response.ok) throw new EngineError(response.diagnostics)
    return response.result as T
  }
  const validateComparison = (before: unknown, after: unknown, comparison: unknown) =>
    result<Comparison>({version: 0, operation: 'validate-comparison', before, after, comparison})
  return {
    parseJson: json => result<Json>({version: 0, operation: 'parse-json', json}),
    normalize: extraction => result<Extraction>({version: 0, operation: 'normalize', extraction}),
    decode: json => result<Extraction>({version: 0, operation: 'decode', json}),
    canonicalize: extraction => result<CanonicalExtraction>({version: 0, operation: 'canonicalize', extraction}),
    validateComparison,
    vary: (before, after) => result<Variation>({version: 0, operation: 'vary', before, after}),
    review: comparison => {
      // Only the changes, so a large comparison isn't sent whole; missing changes stay missing for the engine to report.
      const changes = (comparison as Partial<Comparison> | undefined)?.changes
      return result<ComparisonReview>({version: 0, operation: 'review', comparison: changes === undefined ? {} : {changes}})
    },
    presence: (before, after) =>
      result<PresenceChange>({version: 0, operation: 'presence', before: presenceSide(before), after: presenceSide(after)}),
    attribute: (before, after) =>
      result<ComparisonAttribution>({
        version: 0,
        operation: 'attribute',
        before: attributionSide(before),
        after: attributionSide(after),
      }),
    pair: (before, after) =>
      result<DefinitionPairing>({version: 0, operation: 'pair', before: pairingSide(before), after: pairingSide(after)}),
    async compare(before, after, options: DefaultComparatorOptions = {}) {
      const input = encodeComparatorInput(before, after, options)
      const output = decodeComparatorOutput(await (await comparator()).call(input))
      return validateComparison(before, after, output)
    },
    defaultComparator: async () => ({id: 'default', digest: (await comparator()).digest}),
  }
}
