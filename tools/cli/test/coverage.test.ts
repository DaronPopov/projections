// `test --coverage`: what it plans, and what `measure` counts from a run's recorded coverage.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdirSync, mkdtempSync, readFileSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import test from 'node:test'
import ts from 'typescript'
import {coverageTable, measure} from '../src/lib/coverage.ts'
import {testPlan} from '../src/commands/work/test.ts'

const fixture = fileURLToPath(new URL('fixtures/repo/', import.meta.url))

test('test --coverage runs the Node tests alone, and refuses a browser suite', () => {
  const {runs, notes} = testPlan(fixture, {target: 'app', rust: true, coverage: true})
  assert.deepEqual(
    runs.map(run => [run.command.argv.join(' '), run.coverage]),
    [['npm test --workspace @fixture/app', true]],
  )
  assert.match(notes.join('\n'), /Node tests alone/u)
  assert.throws(() => testPlan(fixture, {target: 'app', coverage: true, browser: 'chromium-desktop'}), /not a browser suite/u)
})

const used = `// A comment line, neither covered nor uncovered.
export type Shape = {size: number}

export function called(shape: Shape): number {
  if (shape.size > 1) {
    return shape.size
  }
  return 0
}

export function uncalled(): string {
  return 'never'
}
`

/**
 * A module with comments, types, a class whose fields V8 initializes in functions of its own, a method with a quoted
 * name, an assigned arrow function, a nested function and a default export: what V8 records of a module loaded but not
 * run, which a module no test loads must match.
 */
const classy = `// A comment, and a type: neither compiles to code.
export type Kind = 'a' | 'b'

export class Never {
  field: number = 1
  handler = (): number => 2
  static count = 0
  method(): Kind {
    return 'a'
  }
}

export const messages = {
  'quoted-name'(): number {
    return 1
  },
}

export function outer(): () => number {
  return function inner() {
    return 1
  }
}

const target: {assigned?: () => number} = {}
target.assigned = () => 3

export default function (): void {}
`

/** A workspace whose test build (with source maps, as the renderers' tsconfig.test.json writes it) one test ran. */
function measuredWorkspace(): {root: string; recording: string} {
  const root = mkdtempSync(join(tmpdir(), 'tools-coverage-'))
  const lib = join(root, 'lib')
  const out = join(lib, 'node_modules/.cache/test')
  mkdirSync(join(lib, 'src'), {recursive: true})
  mkdirSync(out, {recursive: true})
  writeFileSync(join(lib, 'src/used.ts'), used)
  writeFileSync(join(lib, 'src/unused.ts'), 'export function unused(): number {\n  return 1\n}\n')
  writeFileSync(join(lib, 'src/types.ts'), 'export interface Only {\n  types: true\n}\n')
  // One loaded directly as TypeScript (no build, no source map) and none of it called, the same module unloaded.
  writeFileSync(join(lib, 'src/direct.ts'), classy)
  writeFileSync(join(lib, 'src/unloaded-class.ts'), classy)
  const built = ts.transpileModule(used, {
    fileName: 'used.ts',
    compilerOptions: {target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext, sourceMap: true},
  })
  // As tsc writes it beside the script: the source named relative to it.
  const map = (built.sourceMapText ?? '').replace('"sources":["used.ts"]', '"sources":["../../../src/used.ts"]')
  assert.match(map, /"sources":\["\.\.\/\.\.\/\.\.\/src\/used\.ts"\]/u)
  writeFileSync(join(out, 'used.js'), built.outputText.replace(/\/\/# sourceMappingURL=.*$/mu, '//# sourceMappingURL=used.js.map'))
  writeFileSync(join(out, 'used.js.map'), map)
  writeFileSync(
    join(lib, 'run.mjs'),
    "import {called} from './node_modules/.cache/test/used.js'\nimport './src/direct.ts'\ncalled({size: 2})\n",
  )
  const recording = join(root, 'recording')
  const ran = spawnSync(process.execPath, ['run.mjs'], {cwd: lib, env: {...process.env, NODE_V8_COVERAGE: recording}})
  assert.equal(ran.status, 0, ran.stderr.toString())
  return {root, recording}
}

test('coverage: maps what ran back to src/, counts unloaded files as uncovered and only lines that emit code', async () => {
  const {root, recording} = measuredWorkspace()
  const result = await measure(root, 'lib', recording)
  const file = (name: string) => result.least.find(item => item.file === `src/${name}`)
  // used.ts: its uncalled function and the untaken branch are uncovered; the comment, blank and type lines don't count.
  assert.deepEqual(file('used.ts')?.functions, {covered: 1, total: 2, pct: 50})
  const lines = file('used.ts')?.lines ?? {covered: 0, total: 0, pct: 0}
  assert.ok(lines.total < used.split('\n').length - 4, `${lines.total} lines counted`)
  assert.ok(lines.covered > 0 && lines.covered < lines.total)
  // unused.ts, which nothing loaded: all of it uncovered.
  assert.deepEqual(file('unused.ts')?.functions, {covered: 0, total: 1, pct: 0})
  assert.equal(file('unused.ts')?.lines.covered, 0)
  assert.equal(result.unloaded, 3)
  assert.equal(result.files, 5)
  assert.equal(result.lcov, 'coverage/lib/lcov.info')
  // types.ts emits no code: nothing to cover.
  const lcov = readFileSync(join(root, result.lcov), 'utf8')
  // lcov names files relative to the repository, with the platform's separator.
  assert.match(lcov, /^SF:lib[\\/]src[\\/]used\.ts\r?$/mu)
  assert.match(lcov, /^SF:lib[\\/]src[\\/]types\.ts\r?\nFNF:0\r?\nFNH:0\r?\nLF:0\r?\n/mu)
  // Loaded without a source map and not run, or not loaded at all, a module counts the same lines, branches and
  // functions: the class's field initializers, its method, the quoted method, outer, the assigned arrow and the default
  // export, not the comment, the type, the instance field's arrow or the nested function, none of which V8 compiles.
  const loaded = file('direct.ts')
  const unloaded = file('unloaded-class.ts')
  assert.ok(loaded && unloaded)
  assert.deepEqual(loaded.functions, {covered: 1, total: 7, pct: 14.28})
  assert.deepEqual(unloaded.functions, {covered: 0, total: 7, pct: 0})
  assert.deepEqual(loaded.branches.total, unloaded.branches.total)
  assert.equal(loaded.lines.total, unloaded.lines.total)
  assert.ok(loaded.lines.total < classy.split('\n').length - 4)
  assert.match(coverageTable([result]), /^\| lib \| [\d.]+% \(\d+\/\d+\) \| [\d.]+% .* \| 11\.8% \(2\/17\) \| 5 \| 3 \|$/mu)
})

test('coverage: a workspace with nothing to measure reports 100% of nothing rather than failing', async () => {
  const root = mkdtempSync(join(tmpdir(), 'tools-coverage-empty-'))
  mkdirSync(join(root, 'lib'))
  const result = await measure(root, 'lib', join(root, 'recording'))
  assert.deepEqual(result.lines, {covered: 0, total: 0, pct: 100})
  assert.match(coverageTable([result]), /^\| lib \| 100\.0% \(0\/0\) \| 100\.0% \(0\/0\) \| 100\.0% \(0\/0\) \| 0 \| 0 \|$/mu)
})
