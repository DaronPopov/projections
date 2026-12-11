// The dependency rules tools/scripts/check-boundaries.mjs enforces: the npm workspaces' layer table and the crates'
// rules. Both are read from the structural rules that hold them, .github/projections/workspace-dependencies/rules.yaml
// (`tables.layers`) and .github/projections/cargo-dependencies/rules.yaml (`tables.crates`), so this fast local check
// and the projection step (docs/guides/structural-verification.md) judge one table. A new workspace, crate or edge is
// added there.
import {existsSync, readdirSync, readFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {parse} from 'yaml'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const table = (file, name) => parse(readFileSync(join(root, '.github/projections', file), 'utf8')).tables[name]
const list = value => (value === undefined ? [] : Array.isArray(value) ? value : [value])

/** A glob as the rules match it: `**` is any characters, `*` any characters but `/`. */
const pattern = glob =>
  glob.includes('*')
    ? new RegExp(
        `^${glob
          .split('**')
          .map(part => part.replaceAll(/[.+?^${}()|[\]\\]/gu, '\\$&').replaceAll('*', '[^/]*'))
          .join('.*')}$`,
        'u',
      )
    : glob
const matching = (glob, value) => (typeof pattern(glob) === 'string' ? glob === value : pattern(glob).test(value))

/** Every workspace directory, from the root manifest's workspaces (a trailing `/*` lists a directory). */
const workspaces = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).workspaces.flatMap(entry =>
  entry.endsWith('/*')
    ? readdirSync(join(root, entry.slice(0, -2)), {withFileTypes: true})
        .filter(child => child.isDirectory() && existsSync(join(root, entry.slice(0, -2), child.name, 'package.json')))
        .map(child => `${entry.slice(0, -2)}/${child.name}`)
    : [entry],
)
/** A column's globs as the workspace directories they name. */
const named = column => workspaces.filter(directory => list(column).some(glob => matching(glob, directory)))

/** `[directory glob, production, development]` per row, in the table's order: the first matching row applies. */
export const layers = table('workspace-dependencies/rules.yaml', 'layers').rows.map(row => [
  row.key,
  named(row.production),
  named(row.development),
])

/** The workspace's crates, as `[directory, name]`, from the root manifest's members (a trailing `/*` lists a directory). */
function crates() {
  const manifest = readFileSync(join(root, 'Cargo.toml'), 'utf8')
  const members = [...(/members\s*=\s*\[([^\]]*)\]/u.exec(manifest)?.[1] ?? '').matchAll(/"([^"]+)"/gu)].map(match => match[1])
  const directories = members.flatMap(member =>
    member.endsWith('/*')
      ? readdirSync(join(root, member.slice(0, -2)), {withFileTypes: true})
          .filter(entry => entry.isDirectory())
          .map(entry => `${member.slice(0, -2)}/${entry.name}`)
      : [member],
  )
  return directories
    .filter(directory => existsSync(join(root, directory, 'Cargo.toml')))
    .map(directory => [directory, /^\s*name\s*=\s*"([^"]+)"/mu.exec(readFileSync(join(root, directory, 'Cargo.toml'), 'utf8'))?.[1]])
}

const crateRows = table('cargo-dependencies/rules.yaml', 'crates').rows
/** The Projections crates each crate may depend on, by crate directory; `dev` also applies to development dependencies. */
export const crateRules = crates().flatMap(([directory, name]) => {
  // A crate without a row may depend on no first-party crate, as the structural rule reports it until it has one.
  const row = crateRows.find(({key}) => matching(key, name)) ?? {}
  return [{crates: directory, production: list(row.production).map(pattern), dev: list(row.development).map(pattern)}]
})
