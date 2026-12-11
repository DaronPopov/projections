// The cases in conformance/, run against the helper's own functions. The Rust statement of the same rules
// (src/manifest, which `projections explore` calls) runs them too, so neither can change a rule without the other.

import assert from 'node:assert/strict'
import {existsSync, readFileSync} from 'node:fs'
import {registerHooks} from 'node:module'
import path from 'node:path'
import {test} from 'node:test'

// The helper's sources import each other as `.js`, as its bundle builds them; run from source, each is its `.ts`.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('.') && specifier.endsWith('.js') && context.parentURL?.endsWith('.ts')) {
      const source = new URL(`${specifier.slice(0, -'.js'.length)}.ts`, context.parentURL)
      if (existsSync(source)) return next(source.href, context)
    }
    return next(specifier, context)
  },
})

const {branches, labelled} = await import('../src/typescript/conditions.ts')
const {codeTargets, mappings} = await import('../src/typescript/manifest.ts')
const {alternatives} = await import('../src/typescript/outputs.ts')
const {patternMatches} = await import('../src/typescript/patterns.ts')
const {inRange, typesVersionTargets} = await import('../src/typescript/versions.ts')

interface Corpus {
  exports: {
    cases: {
      name: string
      manifest: Record<string, unknown>
      subpaths: {subpath: string; branches: {conditions: string[]; targets: string[]}[]}[]
    }[]
  }
  labels: {
    cases: {
      name: string
      subpath: string
      surfaces: {conditions: string[]; sources: string[]}[]
      entries: {label: string; sources: string[]}[]
    }[]
  }
  ranges: {cases: {range: string; version: string; matches: boolean}[]}
  typesVersions: {cases: {name: string; manifest: Record<string, unknown>; version: string; subpath: string; targets: string[]}[]}
  patterns: {cases: {name: string; subpath: string; pattern: string; files: string[]; exposed: [string, string][]}[]}
  alternatives: {cases: {name: string; target: string; alternatives: string[]}[]}
}

/** The files of cases, one per rule, by the section of `Corpus` each fills. */
const FILES: Record<keyof Corpus, string> = {
  exports: 'exports',
  labels: 'labels',
  ranges: 'ranges',
  typesVersions: 'types-versions',
  patterns: 'patterns',
  alternatives: 'alternatives',
}

/** Whether every section has its cases; the cases' shapes are `cases.schema.json`'s, which DollarLint checks. */
function isCorpus(value: unknown): value is Corpus {
  return (
    typeof value === 'object' &&
    value !== null &&
    Object.keys(FILES).every(section => {
      const found: unknown = Reflect.get(value, section)
      return typeof found === 'object' && found !== null && Array.isArray(Reflect.get(found, 'cases'))
    })
  )
}

const read = (file: string): unknown => JSON.parse(readFileSync(new URL(`../conformance/${file}.json`, import.meta.url), 'utf8'))
const parsed: unknown = Object.fromEntries(Object.entries(FILES).map(([section, file]) => [section, read(file)]))
assert.ok(isCorpus(parsed), 'conformance/ has a file of cases for every rule')
const corpus = parsed

/**
 * A manifest's subpaths as `addPackage` reads them: those not excluded with `null`, each with the code targets of its
 * branches, merged by conditions in the order first reached.
 */
function declared(manifest: Record<string, unknown>) {
  return mappings(manifest)
    .filter(([, value]) => value !== null)
    .map(([subpath, value]) => {
      const merged = new Map<string, {conditions: string[]; targets: string[]}>()
      for (const {conditions, targets} of branches(value)) {
        const key = JSON.stringify(conditions)
        merged.set(key, {conditions, targets: [...(merged.get(key)?.targets ?? []), ...targets]})
      }
      return {subpath, branches: [...merged.values()].map(({conditions, targets}) => ({conditions, targets: codeTargets(targets)}))}
    })
}

for (const {name, manifest, subpaths} of corpus.exports.cases) {
  test(`exports: ${name}`, () => assert.deepEqual(declared(manifest), subpaths))
}

for (const {name, subpath, surfaces, entries} of corpus.labels.cases) {
  test(`labels: ${name}`, () => {
    const found = labelled(
      subpath,
      surfaces.map(({conditions, sources}) => ({conditions, sources: new Set(sources)})),
    ).map(([label, sources]) => ({label, sources: [...sources]}))
    assert.deepEqual(found, entries)
  })
}

test('ranges', () => {
  for (const {range, version, matches} of corpus.ranges.cases) assert.equal(inRange(range, version), matches, `${range} at ${version}`)
})

for (const {name, manifest, version, subpath, targets} of corpus.typesVersions.cases) {
  test(`typesVersions: ${name}`, () => assert.deepEqual(typesVersionTargets(manifest, subpath, version), targets))
}

for (const {name, subpath, pattern, files, exposed: expected} of corpus.patterns.cases) {
  test(`patterns: ${name}`, () => {
    const [head = '', tail = ''] = subpath.split('*')
    const found = patternMatches(pattern, files).map(({star, file}) => [`${head}${star}${tail}`, file])
    assert.deepEqual(found, expected)
  })
}

for (const {name, target, alternatives: expected} of corpus.alternatives.cases) {
  // The helper joins native paths; the cases are `/`-separated, as on every platform but Windows.
  test(`alternatives: ${name}`, () =>
    assert.deepEqual(
      alternatives(target).map(file => file.replaceAll(path.sep, '/')),
      expected,
    ))
}
