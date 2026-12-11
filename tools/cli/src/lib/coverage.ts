// `tools test --coverage`: line, branch and function coverage of a workspace's Node tests. Every Node process the tests
// start records V8's own block coverage (NODE_V8_COVERAGE names where); this merges what the processes recorded, maps it
// back to the workspace's src/ through the source maps its builds write, counts the source files no test loaded as
// uncovered, and writes istanbul's lcov and HTML reports under coverage/ (git ignores it). A line counts only when it
// compiles to code: blank lines, comments, types and imports of types are neither covered nor uncovered.
import {mergeProcessCovs, type ProcessCov} from '@bcoe/v8-coverage'
import {eachMapping, encodedMap, TraceMap} from '@jridgewell/trace-mapping'
import libCoverage from 'istanbul-lib-coverage'
import libReport from 'istanbul-lib-report'
import reports from 'istanbul-reports'
import ts from 'typescript'
import v8ToIstanbul from 'v8-to-istanbul'
import {existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs'
import type {Profiler} from 'node:inspector'
import {basename, dirname, extname, join, relative, resolve, sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {fullCoverage, leastCoveredFiles} from '../constants.ts'
import {unexecuted} from './coverage-blocks.ts'
import {posix, readJson} from './repo.ts'

/** Where the reports go, relative to the repository root; .gitignore lists it. */
export const COVERAGE_DIRECTORY = 'coverage'

export interface Metric {
  covered: number
  total: number
  /** Percent covered, to two decimals; 100 when there is nothing to cover. */
  pct: number
}

export interface FileCoverage {
  file: string
  lines: Metric
  branches: Metric
  functions: Metric
}

export interface WorkspaceCoverage {
  workspace: string
  lines: Metric
  branches: Metric
  functions: Metric
  /** Source files measured, and how many of them no test loaded (all of each counts as uncovered). */
  files: number
  unloaded: number
  /** The HTML report's index and the lcov file, relative to the repository root. */
  html: string
  lcov: string
  /** The files with the most uncovered lines. */
  least: FileCoverage[]
}

/** Source files coverage measures: a workspace's src/, without declarations or tests. */
const SOURCE = /\.(?:[cm]?tsx?|[cm]?jsx?)$/u
const NOT_SOURCE = /\.d\.[cm]?ts$|\.(?:test|spec)\.[cm]?[jt]sx?$/u

function sources(directory: string): string[] {
  if (!existsSync(directory)) return []
  return readdirSync(directory, {recursive: true, withFileTypes: true})
    .filter(entry => entry.isFile() && SOURCE.test(entry.name) && !NOT_SOURCE.test(entry.name))
    .map(entry => join(entry.parentPath, entry.name))
    .toSorted()
}

function inside(directory: string, path: string): boolean {
  return path.startsWith(directory + sep)
}

/**
 * What the processes recorded for scripts in the workspace: its own files and the test build under
 * node_modules/.cache/, not its other dependencies, which other workspaces' tests measure.
 */
function recorded(directory: string, workspace: string): ProcessCov[] {
  if (!existsSync(directory)) return []
  const ownScript = (url: string) => {
    if (!url.startsWith('file:')) return false
    const path = fileURLToPath(url)
    return inside(workspace, path) && (!path.includes(`${sep}node_modules${sep}`) || path.includes(`${sep}node_modules${sep}.cache${sep}`))
  }
  return readdirSync(directory)
    .filter(name => name.endsWith('.json'))
    .map(name => {
      const result = readJson<{result: Profiler.ScriptCoverage[]}>(directory, name)?.result ?? []
      return {result: result.filter(script => ownScript(script.url))}
    })
}

/** A source file transpiled as the builds do, with its source map naming it by its own file name. */
interface Transpiled {
  original: string
  code: string
  map: TraceMap
}

function transpile(path: string): Transpiled {
  const original = readFileSync(path, 'utf8')
  const output = ts.transpileModule(original, {
    fileName: basename(path),
    compilerOptions: {target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX, sourceMap: true},
  })
  if (output.sourceMapText === undefined) throw new Error(`TypeScript wrote no source map for ${path}`)
  return {original, code: output.outputText, map: new TraceMap(output.sourceMapText)}
}

/** The lines of a source file its compiled code maps back to: none for a module of types alone. */
function executableLines(transpiled: Transpiled): Set<number> {
  const lines = new Set<number>()
  eachMapping(transpiled.map, mapping => {
    if (mapping.source !== null) lines.add(mapping.originalLine)
  })
  return lines
}

/** A source file no test loaded: every line, branch and function of its compiled code uncovered. */
async function uncovered(path: string, transpiled: Transpiled): Promise<libCoverage.CoverageMapData> {
  // The script beside the source, so the source map's file name resolves to the source's own path.
  const script = join(dirname(path), `${basename(path, extname(path))}.coverage.js`)
  const converter = v8ToIstanbul(script, 0, {
    source: transpiled.code,
    originalSource: transpiled.original,
    sourceMap: {sourcemap: encodedMap(transpiled.map)},
  })
  await converter.load()
  converter.applyCoverage(unexecuted(transpiled.code))
  const data = converter.toIstanbul()
  converter.destroy()
  // v8-to-istanbul counts a line no block covers as run (a loaded module's comments and declarations); none of this ran.
  for (const file of Object.values(data)) {
    for (const key of Object.keys(file.s)) file.s[key] = 0
    for (const key of Object.keys(file.f)) file.f[key] = 0
    for (const [key, counts] of Object.entries(file.b)) file.b[key] = counts.map(() => 0)
  }
  return data
}

/**
 * Keeps only the lines (v8-to-istanbul's statements, one a line) that compile to code, so a file's denominator is the
 * same whether a test loaded it through a build's source map, loaded it directly or never loaded it.
 */
function executableOnly(data: libCoverage.CoverageMapData, lines: (path: string) => Set<number>) {
  for (const [path, file] of Object.entries(data)) {
    const executable = lines(path)
    const kept = new Set(Object.keys(file.statementMap).filter(key => executable.has(file.statementMap[key]?.start.line ?? 0)))
    file.statementMap = Object.fromEntries(Object.entries(file.statementMap).filter(([key]) => kept.has(key)))
    file.s = Object.fromEntries(Object.entries(file.s).filter(([key]) => kept.has(key)))
  }
}

/** Istanbul's totals, with nothing to cover counting as covered: it says `"Unknown"` there, not a number. */
function metric(summary: libCoverage.Totals): Metric {
  return {covered: summary.covered, total: summary.total, pct: summary.total === 0 ? fullCoverage : summary.pct}
}

/**
 * The coverage of `workspace` (a path relative to `root`) from what its tests recorded in `directory`, with its reports
 * written to coverage/<workspace>/.
 */
export async function measure(root: string, workspace: string, directory: string): Promise<WorkspaceCoverage> {
  const real = realpathSync(resolve(root, workspace))
  const src = join(real, 'src')
  const map = libCoverage.createCoverageMap({})
  const transpiled = new Map<string, Transpiled>()
  const compiled = (path: string) => {
    const known = transpiled.get(path)
    if (known) return known
    const made = transpile(path)
    transpiled.set(path, made)
    return made
  }
  const lines = (path: string) => executableLines(compiled(path))
  const merged = mergeProcessCovs(recorded(directory, real))
  for (const script of merged.result) {
    const converter = v8ToIstanbul(fileURLToPath(script.url), 0, undefined, file => !inside(src, file))
    await converter.load()
    converter.applyCoverage(script.functions)
    const data = converter.toIstanbul()
    converter.destroy()
    executableOnly(data, lines)
    map.merge(data)
  }
  const loaded = new Set(map.files())
  const unloaded = sources(src).filter(path => !loaded.has(path))
  for (const path of unloaded) {
    const data = await uncovered(path, compiled(path))
    executableOnly(data, lines)
    map.merge(data)
  }

  const output = join(root, COVERAGE_DIRECTORY, workspace)
  rmSync(output, {recursive: true, force: true})
  mkdirSync(output, {recursive: true})
  const context = libReport.createContext({dir: output, coverageMap: map, defaultSummarizer: 'nested'})
  reports.create('html', {}).execute(context)
  reports.create('lcovonly', {file: 'lcov.info', projectRoot: realpathSync(root)}).execute(context)

  const files = map.files().map(file => {
    const summary = map.fileCoverageFor(file).toSummary()
    return {
      file: posix(relative(real, file)),
      lines: metric(summary.lines),
      branches: metric(summary.branches),
      functions: metric(summary.functions),
    }
  })
  const total = map.getCoverageSummary()
  const relativeOutput = posix(relative(root, output))
  return {
    workspace,
    lines: metric(total.lines),
    branches: metric(total.branches),
    functions: metric(total.functions),
    files: files.length,
    unloaded: unloaded.length,
    html: `${relativeOutput}/index.html`,
    lcov: `${relativeOutput}/lcov.info`,
    least: files
      .filter(file => file.lines.covered < file.lines.total)
      .toSorted((a, b) => b.lines.total - b.lines.covered - (a.lines.total - a.lines.covered) || a.file.localeCompare(b.file))
      .slice(0, leastCoveredFiles),
  }
}

function cell(value: Metric): string {
  return `${value.pct.toFixed(1)}% (${value.covered}/${value.total})`
}

/** A Markdown table of the workspaces' coverage, for a terminal, a pull request or a job summary. */
export function coverageTable(results: readonly WorkspaceCoverage[]): string {
  const rows = results.map(
    result =>
      `| ${result.workspace} | ${cell(result.lines)} | ${cell(result.branches)} | ${cell(result.functions)} | ${result.files} | ${result.unloaded} |`,
  )
  return ['| Workspace | Lines | Branches | Functions | Files | Not loaded |', '| --- | --- | --- | --- | --- | --- |', ...rows].join('\n')
}

/** Writes coverage/summary.md and coverage/summary.json for the workspaces measured, returning the summary's path. */
export function writeSummary(root: string, results: readonly WorkspaceCoverage[]): string {
  const directory = join(root, COVERAGE_DIRECTORY)
  mkdirSync(directory, {recursive: true})
  const least = results
    .filter(result => result.least.length)
    .map(result => [
      `### ${result.workspace}`,
      '',
      ...result.least.map(file => `- \`${file.file}\`: ${cell(file.lines)} of lines, ${cell(file.branches)} of branches`),
    ])
  const markdown = [
    '## Coverage of the Node tests',
    '',
    'Report only: no threshold applies. A source file no test loads counts as wholly uncovered ("Not loaded").',
    '',
    coverageTable(results),
    '',
    '## Files with the most uncovered lines',
    '',
    ...least.flatMap(lines => [...lines, '']),
  ].join('\n')
  writeFileSync(join(directory, 'summary.md'), markdown)
  writeFileSync(join(directory, 'summary.json'), `${JSON.stringify(results, null, 2)}\n`)
  return `${COVERAGE_DIRECTORY}/summary.md`
}
