// A projection's custom renderer in the artifact: its built bundle (index.html and renderer.json) copied from the
// checkout the job projected, at renderers/<id>/, and listed in the manifest with each file's SHA-256, so a consumer
// that never checks out the repository (the pull request comparison, a hosted view) can draw the extraction the way
// the repository does. Built-in renderers aren't packaged: the manifest's producer names the CLI, which has them.
import {createHash} from 'node:crypto'
import {existsSync, lstatSync, readFileSync} from 'node:fs'
import path from 'node:path'

/** The two files a renderer bundle holds; nothing else in its directory is served or packaged. */
export const rendererFiles = ['index.html', 'renderer.json']
/** The most bytes either bundle file may have: a renderer's build is self-contained, but never this large. */
export const maxRendererFileBytes = 32 * 1024 * 1024
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

/** The custom renderer bundle a saved document's definition names, project-relative; undefined for a built-in. */
export function documentBundle(document) {
  const definition =
    document?.format === 'projections.comparison' ? document.after?.provenance?.definition : document?.provenance?.definition
  const bundle = definition?.renderer?.bundle
  return typeof bundle === 'string' && bundle ? bundle : undefined
}

/**
 * A project-relative path as `/`-separated parts, or undefined when it is absolute or leaves the project (as the CLI
 * resolves a definition's paths).
 */
export function projectPath(relative) {
  if (typeof relative !== 'string' || relative.length > 1024 || relative.includes('\0') || /^(?:[\\/]|[A-Za-z]:)/u.test(relative)) {
    return undefined
  }
  const parts = []
  for (const part of relative.split(/[\\/]/u)) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (!parts.length) return undefined
      parts.pop()
    } else parts.push(part)
  }
  return parts.length ? parts.join('/') : undefined
}

/**
 * The project the CLI reads definitions from when run in `start`: the nearest directory from `start` up to its
 * repository's root that holds `.github/projections` or `.projections`; `start` when none does.
 */
export function projectDirectory(start) {
  for (let directory = path.resolve(start); ; directory = path.dirname(directory)) {
    if (['.github/projections', '.projections'].some(name => existsSync(path.join(directory, name)))) return directory
    if (existsSync(path.join(directory, '.git')) || path.dirname(directory) === directory) return path.resolve(start)
  }
}

/**
 * Reads the built bundle `bundle` (project-relative) from `project`: `{files: [[name, bytes], …]}`, or `{reason}` when
 * it isn't there (its build step didn't run in this job, say) or isn't a plain, bounded pair of files.
 */
export function readBundle(project, bundle) {
  const relative = projectPath(bundle)
  if (!relative) return {reason: `its bundle ${bundle} is outside the project`}
  const directory = path.join(project, relative)
  const files = []
  for (const name of rendererFiles) {
    const file = path.join(directory, name)
    let stat
    try {
      stat = lstatSync(file)
    } catch {
      return {reason: `${relative}/${name} isn't in the checkout; build the renderer before this step`}
    }
    if (!stat.isFile()) return {reason: `${relative}/${name} isn't a regular file`}
    if (stat.size > maxRendererFileBytes) return {reason: `${relative}/${name} exceeds ${maxRendererFileBytes} bytes`}
    files.push([name, readFileSync(file)])
  }
  return {files}
}

/**
 * The manifest fields for one extracted projection's custom renderer, adding its files to `files` at
 * `renderers/<id>/`: `{renderer: {bundle, files: [{path, sha256}, …]}}`, or none for a built-in renderer or a bundle
 * `read` can't supply (then `warning` says why).
 * @param {string} id
 * @param {any} document The projection's saved extraction.
 * @param {Map<string, Buffer>} files
 * @param {((bundle: string) => {files?: [string, Buffer][], reason?: string}) | undefined} read
 * @returns {{renderer?: {bundle: string, files: {path: string, sha256: string}[]}, warning?: string}}
 */
export function withRenderer(id, document, files, read) {
  const bundle = documentBundle(document)
  if (!bundle || !read) return {}
  const found = read(bundle)
  if (!found.files) return {warning: `Its custom renderer isn't in the artifact: ${found.reason}`}
  const entries = found.files.map(([name, bytes]) => {
    const file = `renderers/${id}/${name}`
    files.set(file, bytes)
    return {path: file, sha256: sha256(bytes)}
  })
  return {renderer: {bundle, files: entries}}
}
