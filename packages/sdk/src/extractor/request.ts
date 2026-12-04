// The extractor request: `readRequest()` reads it from stdin and checks it is one this module speaks, and `request` is
// the request read the first time it is used, with accessors for what extractors usually read. The Python module
// (packages/cli/python/projections) does the same, with the same messages; the conformance fixtures in
// packages/schemas/fixtures/extractor-helpers.json hold both to it.
import {execFileSync} from 'node:child_process'
import {lstatSync, readFileSync, readdirSync} from 'node:fs'
import {join, sep} from 'node:path'
import {isatty} from 'node:tty'
import type {Definition, Extraction, ExtractorRequest} from '@githubnext/projections-schemas'
import {quoted} from './messages.ts'
import {PROTOCOL_VERSION} from './result.ts'

/** The project's directory under `directory`, as Python's `os.path.join` makes it, so both helpers agree. */
function within(directory: string, project: string): string {
  if (!project) return directory
  const separated = directory.endsWith('/') || (sep === '\\' && directory.endsWith('\\'))
  return `${directory}${separated ? '' : sep}${project.split('/').join(sep)}`
}

/** Files and symlinks under `directory`, `/`-separated and relative to it, without following symlinked directories. */
function walk(directory: string, prefix = ''): string[] {
  return readdirSync(directory, {withFileTypes: true}).flatMap(entry => {
    const name = `${prefix}${entry.name}`
    if (entry.isDirectory()) return walk(join(directory, entry.name), `${name}/`)
    return entry.isFile() || entry.isSymbolicLink() ? [name] : []
  })
}

/** What Git lists in the checkout directory `directory`, relative to it: tracked files and untracked ones it doesn't ignore. */
function listed(directory: string): string[] {
  const output = execFileSync('git', ['-c', 'core.fsmonitor=false', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: directory,
    encoding: 'utf8',
    maxBuffer: 1024 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  // A tracked file deleted from the working tree is listed too, and a nested repository as `name/`.
  return output.split('\0').filter(name => {
    if (!name || name.endsWith('/')) return false
    try {
      const stat = lstatSync(join(directory, name))
      return stat.isFile() || stat.isSymbolicLink()
    } catch {
      return false
    }
  })
}

/** UTF-8 byte order, as the Rust SDK and Python sort paths. */
function byBytes(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b))
}

/**
 * The extractor request: the protocol's JSON object, with accessors. `request.repository.root` and the rest of the
 * protocol still work; `JSON.stringify(request)` writes the request as it came.
 */
export class Request {
  readonly #read: () => ExtractorRequest
  #value: ExtractorRequest | undefined

  /** The request `value`; without one, the request on stdin, read the first time it is used. */
  constructor(value?: ExtractorRequest) {
    this.#value = value
    this.#read = () => readRequest().toJSON()
  }

  /** The request's JSON object. */
  toJSON(): ExtractorRequest {
    return (this.#value ??= this.#read())
  }

  /** The request as it may come: one built by hand can leave out any field, which the accessors answer for. */
  #given(): Partial<ExtractorRequest> {
    return this.toJSON()
  }

  /** `protocolVersion`: the extractor protocol's version. */
  get protocolVersion(): ExtractorRequest['protocolVersion'] {
    return this.toJSON().protocolVersion
  }

  /** `projection`: the projection's `id` and `definition`. */
  get projection(): ExtractorRequest['projection'] {
    return this.toJSON().projection
  }

  /** `repository`: where the examined revision is and what it is. */
  get repository(): ExtractorRequest['repository'] {
    return this.#given().repository ?? ({} as ExtractorRequest['repository'])
  }

  /** `capabilities`: whether the run is trusted and may use the network. */
  get capabilities(): ExtractorRequest['capabilities'] {
    return this.toJSON().capabilities
  }

  /** `generations`: the generation store's snapshot, when it holds values to reuse. */
  get generations(): ExtractorRequest['generations'] {
    return this.toJSON().generations
  }

  /** The definition's project, relative to the repository's root and `/`-separated; `""` for the root. */
  get project(): string {
    return this.repository.project ?? ''
  }

  /** The examined revision's root directory (`repository.root`). */
  get repositoryRoot(): string {
    const root = this.repository.root
    if (typeof root !== 'string' || !root) {
      throw new Error("This request has no repository.root, so the extractor can't read the examined revision")
    }
    return root
  }

  /** The project's directory in the examined revision: read its files here, and give evidence relative to it. */
  get root(): string {
    return within(this.repositoryRoot, this.project)
  }

  /**
   * The project's files in the examined revision: project-relative, `/`-separated and in byte order, only those in
   * `repository.scope` when it declares one. In a checkout (the working tree in place, or a workspace) they are what
   * Git lists, tracked files and untracked ones it doesn't ignore, so installed dependencies and build output are left
   * out; in a copy (`materialized`, which has no `.git`) they are every file under `root`. Either way they include the
   * build output the definition declares (`repository.buildOutputs`), even where Git ignores it. List the revision's
   * files with this rather than walking `root` or running `git ls-files` yourself, which fails in a copy.
   */
  files(): string[] {
    // Listed from the repository's root, so a revision from before a nested project existed has no files in it.
    const root = this.repositoryRoot
    // A checkout the runner listed without Git (`repository.files`) is read from that listing.
    const listing = this.repository.files?.file
    const disk = (): string[] => (this.repository.mode === 'materialized' ? walk(root) : listed(root))
    const names = [
      ...(listing ? readFileSync(listing, 'utf8').split('\0').filter(Boolean) : disk()),
      ...(this.repository.buildOutputs ?? []),
    ]
    const scope = this.repository.scope
    const prefix = this.project ? `${this.project}/` : ''
    const inScope = (path: string): boolean => !scope || scope.some(entry => path === entry || path.startsWith(`${entry}/`))
    const files = names.filter(path => path.startsWith(prefix) && inScope(path)).map(path => path.slice(prefix.length))
    return [...new Set(files)].toSorted(byBytes)
  }

  /** The project's directory where its dependencies (`node_modules`, a virtualenv) are installed, if anywhere. */
  get checkout(): string | undefined {
    const checkout = this.repository.checkout
    return typeof checkout === 'string' && checkout ? within(checkout, this.project) : undefined
  }

  /** The projection's ID. */
  get id(): string {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- undefined without a projection, as Python's None
    return this.projection?.id
  }

  /** The projection's definition. */
  get definition(): Definition {
    return this.#given().projection?.definition ?? ({} as Definition)
  }

  /** The definition's `inputs`, or `{}`. */
  get inputs(): NonNullable<Definition['inputs']> {
    return this.definition.inputs ?? {}
  }

  /** The upstream built-in extractions the definition names, by name, or `{}`. */
  get upstream(): Readonly<Record<string, Extraction>> {
    return (this.toJSON().upstream as Record<string, Extraction> | undefined) ?? {}
  }

  /** Whether the run is trusted (`--trust`). */
  get trusted(): boolean {
    // The request isn't validated: without capabilities, or with anything but `true`, the run isn't trusted.
    const capabilities: unknown = this.toJSON().capabilities
    return typeof capabilities === 'object' && capabilities !== null && 'trusted' in capabilities && capabilities.trusted === true
  }
}

/**
 * Reads the extractor request from the file descriptor `fd` (default: stdin) and returns it as a `Request`, failing
 * with a clear message when there is none, it isn't JSON or it speaks another protocol version.
 */
export function readRequest(fd = 0): Request {
  if (isatty(fd)) {
    throw new Error(
      'No extractor request on stdin. Projections sends one when it runs this extractor ' +
        '(projections show -p <id> --trust); to run it by hand, pipe a request in',
    )
  }
  let value: unknown
  try {
    value = JSON.parse(readFileSync(fd, 'utf8'))
  } catch (error) {
    throw new SyntaxError(`The extractor request on stdin is not JSON: ${(error as Error).message}`, {cause: error})
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError('The extractor request on stdin is not a JSON object')
  }
  const version = (value as {protocolVersion?: unknown}).protocolVersion
  if (version !== PROTOCOL_VERSION) {
    throw new RangeError(
      `The extractor request has ${version === undefined ? 'no protocolVersion' : `protocolVersion ${quoted(version)}`}; ` +
        `this module speaks ${PROTOCOL_VERSION}. Use the module of the Projections that runs the extractor`,
    )
  }
  return new Request(value as ExtractorRequest)
}

/** The extractor request on stdin, read the first time it is used: `request.root`, `request.inputs`, … */
export const request: Request = new Request()
