// Turning a caught error into `undefined` hides failures as missing data, letting failed requests or unreadable files
// pass silently. This script flags `.catch(() => undefined)` and `catch { return undefined }` in non-test repo code.
// Return a typed outcome instead (absent vs. failed with a reason) and report errors. Intentional probes (existence
// checks, optional parses) are allowlisted in .silent-failures.yaml with exact per-file counts and reasons; any count
// mismatch fails so the list stays current.
import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {parse} from 'yaml'

const script = /\.[cm]?[jt]sx?$/u
const patterns = [
  /\.catch\(\s*\(\s*\)\s*=>\s*undefined\s*\)/gu,
  /\bcatch(?:\s*\(\s*(?:\w+\s*)?\))?\s*\{\s*return\s+undefined\s*(?:;\s*)?\}/gu,
]

export const advice =
  'Turning a failure into undefined hides it as absence: return a typed outcome (absent vs. failed with a reason) and report the error, or add genuine probes to .silent-failures.yaml with a reason'

/** Whether `path` (relative to the root, '/'-separated) is code the rule reads: scripts outside tests and fixtures. */
export function read(path) {
  if (!script.test(path) || !(path.startsWith('packages/') || path.startsWith('tools/'))) return false
  // This rule's own patterns and comments.
  if (path === 'tools/scripts/check-silent-failures.mjs') return false
  if (/(?:^|\/)(?:test|tests|fixtures|snapshots|vendor|upstream|browser|__tests__|dist)\//u.test(path)) return false
  return !/\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(path) && !/\.d\.[cm]?ts$/u.test(path)
}

/** The 1-based lines in `text` where a failure is turned into `undefined`. */
export function findings(text) {
  const lines = []
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) lines.push(text.slice(0, match.index).split('\n').length)
  }
  return lines.toSorted((a, b) => a - b)
}

/** The files whose findings `allowed` (the .silent-failures.yaml entries) doesn't account for, and its stale entries. */
export function check(files, allowed) {
  for (const entry of allowed) {
    if (!entry.path || !Number.isInteger(entry.count) || entry.count < 1 || !entry.reason?.trim()) {
      throw new Error(`.silent-failures.yaml: every entry needs a path, a count and a reason: ${JSON.stringify(entry)}`)
    }
  }
  const found = new Map(files.map(([path, text]) => [path, findings(text)]).filter(([, lines]) => lines.length))
  const violations = []
  for (const [path, lines] of found) {
    const entry = allowed.find(candidate => candidate.path === path)
    if (!entry || lines.length > entry.count) violations.push({path, lines, allowed: entry?.count ?? 0})
  }
  const stale = allowed.filter(entry => (found.get(entry.path)?.length ?? 0) < entry.count)
  return {violations, stale}
}

if (import.meta.main) {
  const root = fileURLToPath(new URL('../../', import.meta.url))
  const paths = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', 'packages', 'tools'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
    .split('\0')
    .filter(path => path && read(path))
  const files = []
  for (const path of paths) {
    try {
      files.push([path, readFileSync(join(root, path), 'utf8')])
    } catch (error) {
      // A tracked file deleted in the working tree.
      if (error.code !== 'ENOENT') throw error
    }
  }
  const allowed = parse(readFileSync(join(root, '.silent-failures.yaml'), 'utf8'))?.allow ?? []
  const {violations, stale} = check(files, allowed)
  const problems = [
    ...violations.map(
      ({path, lines, allowed: count}) =>
        `${path}:${lines.join(',')}: ${lines.length} failure${lines.length === 1 ? '' : 's'} read as undefined, ${count} allowed\n  ${advice}`,
    ),
    ...stale.map(entry => `.silent-failures.yaml: ${entry.path} has fewer than ${entry.count}; lower or remove the entry`),
  ]
  if (problems.length) throw new Error(`Failures read as absence:\n${problems.join('\n')}`)
  const total = allowed.reduce((sum, entry) => sum + entry.count, 0)
  console.log(`Silent failures: none in ${files.length} files beyond the ${total} probes in .silent-failures.yaml`)
}
