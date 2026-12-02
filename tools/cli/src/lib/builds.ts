// Whether a workspace's build output (its dist) is there, complete and current with its inputs: TypeScript in the
// workspaces that depend on it reads that dist, so a fast typecheck, `build` and `doctor` need to know.
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync} from 'node:fs'
import {dirname, join, relative, sep} from 'node:path'
import type {Unit} from './packages.ts'
import {newestOutput} from './repo.ts'

/** `incomplete`: a `tools build` of it started and didn't succeed, so its outputs may be partial whatever their times. */
export type BuildState = 'unbuilt' | 'stale' | 'incomplete' | 'current'

export type BuildStatus = {state: 'current'} | {state: Exclude<BuildState, 'current'>; reason: string}

/**
 * What `tools build` knows beyond file times, per workspace: `checked`, when it last rebuilt the workspace and found
 * its outputs unchanged (ms; it keeps those outputs' old times, so this says they are current all the same),
 * `building`, set while a build runs and cleared only when it succeeds, and from its last successful build the
 * signature of its build inputs besides its src (`inputs`, see `inputSignature`), the files it produced (`outputs`,
 * relative to the workspace) and when it recorded them (`recorded`, ms). `changed` is when a successful build last ran
 * from inputs other than the build before it (ms): what depends on it may read those inputs directly (a stylesheet a
 * renderer bundles), so it is newer than them however its own outputs came out.
 */
export interface BuildRecord {
  checked?: number
  building?: boolean
  changed?: number
  inputs?: string
  outputs?: string[]
  recorded?: number
}

const recordsFile = (root: string) => join(root, 'node_modules', '.cache', 'projections-tools', 'builds.json')

export function buildRecords(root: string): Record<string, BuildRecord> {
  try {
    return JSON.parse(readFileSync(recordsFile(root), 'utf8')) as Record<string, BuildRecord>
  } catch {
    return {}
  }
}

export function recordBuild(root: string, path: string, record: BuildRecord): void {
  const file = recordsFile(root)
  mkdirSync(dirname(file), {recursive: true})
  writeFileSync(file, `${JSON.stringify({...buildRecords(root), [path]: record}, null, 2)}\n`)
}

/**
 * The newest modification time under a source directory, its directories' own included: deleting or renaming a file
 * changes only its directory's time, and a build must see that as much as an edit.
 */
export function newestSource(root: string, directory: string): number {
  let newest = 0
  const visit = (path: string) => {
    newest = Math.max(newest, statSync(path).mtimeMs)
    for (const entry of readdirSync(path, {withFileTypes: true})) {
      if (entry.isDirectory()) visit(join(path, entry.name))
      else if (entry.isFile()) newest = Math.max(newest, statSync(join(path, entry.name)).mtimeMs)
    }
  }
  visit(join(root, directory))
  return newest
}

const posix = (path: string) => path.split(sep).join('/')
const isFile = (path: string) => existsSync(path) && statSync(path).isFile()

/** Configuration at a workspace's top level that its build reads: its manifest, tsconfigs and tool configs. */
const configFile = /^(?:package\.json|tsconfig.*\.json|.+\.config\.[cm]?[jt]s)$/u

/**
 * Test scaffolding at a workspace's top level, which tests and the harness read at run time and no build does; its
 * src (whose times decide on their own) and what a build writes.
 */
const notInput = /^(?:src|test|tests|browser|fixtures|scenarios\.json|dist|artifacts|target|node_modules)(?:\/|$)/u

/** A workspace's files as git sees them (tracked and present, or untracked and not ignored), else a walk. */
function workspaceFiles(root: string, directory: string): string[] {
  const listed = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', directory], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  if (listed.status === 0) return listed.stdout.split('\0').filter(path => path !== '' && isFile(join(root, path)))
  const files: string[] = []
  const visit = (path: string) => {
    for (const entry of readdirSync(path, {withFileTypes: true})) {
      if (entry.isDirectory() && !/^(?:\.git|node_modules|dist|artifacts|target)$/u.test(entry.name)) visit(join(path, entry.name))
      else if (entry.isFile()) files.push(posix(relative(root, join(path, entry.name))))
    }
  }
  visit(join(root, directory))
  return files
}

/**
 * Every file in the workspace its build may read besides its src: stylesheets, assets, templates, vendored code,
 * configuration. Not test scaffolding (`notInput`), Markdown, or a package nested in it (a directory of its own with a
 * package.json or Cargo.toml).
 */
function workspaceInputs(root: string, unit: Unit): string[] {
  const files = workspaceFiles(root, unit.path).map(path => posix(relative(unit.path, path)))
  const nested = files.filter(path => /\/(?:package\.json|Cargo\.toml)$/u.test(path)).map(path => `${dirname(path)}/`)
  return files
    .filter(path => !notInput.test(path) && !path.endsWith('.md') && !nested.some(prefix => path.startsWith(prefix)))
    .map(path => posix(join(unit.path, path)))
}

/**
 * A workspace's build inputs besides its src, as paths from the root, sorted: every file in it a build may read
 * (`workspaceInputs`: its manifest, tsconfigs and tool configs, scripts, stylesheets, assets), the shared tsconfigs
 * its own extend, and the files its build scripts (and the npm scripts they run) name.
 */
export function buildInputs(root: string, unit: Unit): string[] {
  const directory = join(root, unit.path)
  const inputs = new Set<string>()
  const add = (path: string) => inputs.add(posix(relative(root, path)))
  const tsconfigs: string[] = []
  for (const entry of readdirSync(directory, {withFileTypes: true})) {
    if (entry.isFile() && configFile.test(entry.name)) {
      add(join(directory, entry.name))
      if (entry.name.startsWith('tsconfig')) tsconfigs.push(join(directory, entry.name))
    }
  }
  // The configs followed so far: one already among the workspace's files still has its own `extends` to follow.
  const followed = new Set(tsconfigs)
  for (const path of workspaceInputs(root, unit)) add(join(root, path))
  // Relative `extends` only: a package's tsconfig is a dependency, which the lockfile versions.
  while (tsconfigs.length) {
    const tsconfig = tsconfigs.pop()!
    const extended = /"extends"\s*:\s*("[^"]*"|\[[^\]]*\])/u.exec(readFileSync(tsconfig, 'utf8'))?.[1] ?? ''
    for (const [, name] of extended.matchAll(/"(\.{1,2}\/[^"]*)"/gu)) {
      const path = join(dirname(tsconfig), name!.endsWith('.json') ? name! : `${name}.json`)
      if (isFile(path) && !followed.has(path)) {
        followed.add(path)
        add(path)
        tsconfigs.push(path)
      }
    }
  }
  const manifest = join(directory, 'package.json')
  const scripts = isFile(manifest) ? ((JSON.parse(readFileSync(manifest, 'utf8')) as {scripts?: Record<string, string>}).scripts ?? {}) : {}
  const queue = ['prebuild', 'build', 'postbuild']
  for (const name of queue) {
    const script = scripts[name]
    if (script === undefined) continue
    for (const [, run] of script.matchAll(/\bnpm run ([\w:.-]+)/gu)) {
      for (const next of [`pre${run}`, run!, `post${run}`]) if (!queue.includes(next)) queue.push(next)
    }
    for (const token of script.split(/[\s"'\x60=;&|()<>]+/u)) {
      if (!/[./]/u.test(token) || token.startsWith('-')) continue
      const path = join(directory, token)
      // What the build writes is not an input to it.
      const within = posix(relative(directory, path))
      if (/^(?:dist|artifacts|node_modules)(?:\/|$)/u.test(within) || !isFile(path)) continue
      add(path)
    }
  }
  return [...inputs].toSorted()
}

/** The content signature of the files `buildInputs` lists: a build is current only with the inputs it was built from. */
export function inputSignature(root: string, inputs: readonly string[]): string {
  const hash = createHash('sha256')
  for (const input of inputs) {
    const content = readFileSync(join(root, input))
    hash.update(`${input}\0${content.length}\0`).update(content)
  }
  return hash.digest('hex')
}

/** Whether a build ran from other inputs than the build before it; with none on record, nothing is known to change. */
export function inputsChanged(previous: BuildRecord | undefined, inputs: string): boolean {
  return previous?.inputs !== undefined && previous.inputs !== inputs
}

/**
 * When a dependency last changed what a dependant reads of it: its outputs' newest time, or when a build last ran from
 * changed inputs (`BuildRecord.changed`), which a dependant may read directly.
 */
export function changeTime(root: string, path: string, records = buildRecords(root)): number {
  return Math.max(newestOutput(root, `${path}/dist`) ?? 0, records[path]?.changed ?? 0)
}

/** When a workspace's outputs were last known current: their newest time, or a later check that found them unchanged. */
export function outputTime(root: string, unit: Unit, records = buildRecords(root)): number | undefined {
  const output = newestOutput(root, `${unit.path}/dist`)
  return output === undefined ? undefined : Math.max(output, records[unit.path]?.checked ?? 0)
}

/**
 * The state of a workspace's dist and, unless it is current, why; undefined when it builds no dist from a src (a
 * crate, a script-only workspace). With a signature from its last `tools build`, its inputs besides src must match it
 * and the outputs that build produced must all still be there. Without one, or when its outputs were written since
 * (by `npm run build`), those inputs must be older than its dist, as its src must be either way.
 */
export function buildStatus(root: string, unit: Unit, records = buildRecords(root)): BuildStatus | undefined {
  if (!unit.kinds.includes('npm') || !unit.scripts.includes('build') || !existsSync(join(root, unit.path, 'src'))) return undefined
  const output = outputTime(root, unit, records)
  if (output === undefined) return {state: 'unbuilt', reason: 'not built'}
  const record = records[unit.path]
  if (record?.building) return {state: 'incomplete', reason: 'its last build did not finish'}
  if (newestSource(root, `${unit.path}/src`) > output) return {state: 'stale', reason: 'src is newer than dist'}
  const inputs = buildInputs(root, unit)
  const written = newestOutput(root, `${unit.path}/dist`) ?? 0
  if (record?.inputs === undefined || record.recorded === undefined || written > record.recorded) {
    const newer = inputs.find(input => statSync(join(root, input)).mtimeMs > output)
    return newer ? {state: 'stale', reason: `${newer} is newer than dist`} : {state: 'current'}
  }
  if (inputSignature(root, inputs) !== record.inputs) return {state: 'stale', reason: 'its build inputs changed since its last build'}
  const missing = record.outputs?.find(path => !existsSync(join(root, unit.path, path)))
  return missing ? {state: 'stale', reason: `${unit.path}/${missing} is missing`} : {state: 'current'}
}

/** The state of a workspace's dist, or undefined when it builds no dist from a src (a crate, a script-only workspace). */
export function buildState(root: string, unit: Unit, records = buildRecords(root)): BuildState | undefined {
  return buildStatus(root, unit, records)?.state
}

/** The workspaces `unit` depends on, directly or transitively, in dependency order (dependencies first). */
export function dependenciesOf(units: readonly Unit[], unit: Unit): Unit[] {
  const byPath = new Map(units.map(entry => [entry.path, entry]))
  const ordered: Unit[] = []
  const seen = new Set<string>()
  const visit = (path: string) => {
    if (seen.has(path)) return
    seen.add(path)
    const entry = byPath.get(path)
    if (!entry) return
    for (const dependency of entry.dependsOn) visit(dependency)
    if (entry !== unit) ordered.push(entry)
  }
  visit(unit.path)
  return ordered
}

export const builds = (unit: Unit | undefined): boolean => Boolean(unit?.kinds.includes('npm') && unit.scripts.includes('build'))

/** Why a workspace that builds Rust always runs its build. */
export const cargoDecides = 'builds Rust, which Cargo keeps current'

/** Why `unit` needs building, or undefined when its dist is current. `rebuilt` holds the workspaces built this run. */
export function staleness(root: string, units: readonly Unit[], unit: Unit, rebuilt: ReadonlySet<string>): string | undefined {
  const records = buildRecords(root)
  const status = buildStatus(root, unit, records)
  // Output known to be out of date says so; otherwise Cargo decides for itself what a Rust build needs, outside the
  // workspace's directory too.
  if (status !== undefined && status.state !== 'current') return status.reason
  if (unit.kinds.includes('crate') || unit.dependsOn.some(path => units.find(entry => entry.path === path)?.kinds.includes('crate'))) {
    return cargoDecides
  }
  if (status === undefined) return 'has no src and dist to compare'
  const changed = unit.dependsOn.find(path => rebuilt.has(path))
  if (changed) return `${changed} was rebuilt`
  const output = outputTime(root, unit, records) ?? 0
  const newer = unit.dependsOn.find(path => builds(units.find(entry => entry.path === path)) && changeTime(root, path, records) > output)
  return newer ? `${newer} was built after it` : undefined
}

/**
 * Why a workspace in a build's plan is built, or undefined when it isn't: every one when forced, a target when asked
 * for (unless only what is out of date is built, `stale`), else when it is out of date (`staleness`).
 */
export function buildReason(
  root: string,
  units: readonly Unit[],
  unit: Unit,
  rebuilt: ReadonlySet<string>,
  options: {force?: boolean | undefined; stale?: boolean | undefined; target: boolean},
): string | undefined {
  if (options.force) return 'forced'
  if (options.target && !options.stale) return 'asked for'
  return staleness(root, units, unit, rebuilt)
}
