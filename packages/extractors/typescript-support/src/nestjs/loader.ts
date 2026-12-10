import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import type * as NodeModule from 'node:module'
import path from 'node:path'
import ts from 'typescript'
import {withoutBom} from '../json/parse.js'
import {describe, nearest, slash, sourceFile, within} from './model.js'
import {transpile} from './transpile.js'

/**
 * Compiler options for loading the application: the project's tsconfig, emitting
 * CommonJS with the legacy decorators and decorator metadata Nest requires.
 */
export function compilerOptions(root: string, configured: string | undefined, directory: string): ts.CompilerOptions {
  const file = configured ?? nearest(root, directory, 'tsconfig.json')
  let options: ts.CompilerOptions = {}
  if (file) {
    const read = ts.readConfigFile(file, name => ts.sys.readFile(name))
    if (read.error && configured) {
      throw new Error(`Cannot read ${slash(path.relative(root, file))}: ${ts.flattenDiagnosticMessageText(read.error.messageText, '\n')}`)
    }
    // A base config extended from an uninstalled package is not fatal: only module
    // resolution and decorator emit matter here, and those are set below. Naming the
    // file records it as `configFilePath`, which a JSX problem names.
    if (!read.error) options = ts.parseJsonConfigFileContent(read.config, ts.sys, path.dirname(file), undefined, file).options
  }
  return {
    ...options,
    module: ts.ModuleKind.CommonJS,
    moduleResolution: options.moduleResolution ?? ts.ModuleResolutionKind.Node10,
    target: options.target ?? ts.ScriptTarget.ES2021,
    experimentalDecorators: true,
    emitDecoratorMetadata: true,
    sourceMap: false,
    inlineSourceMap: false,
    inlineSources: false,
    declaration: false,
    declarationMap: false,
    noEmit: false,
    isolatedModules: true,
    verbatimModuleSyntax: false,
  }
}

interface ModuleClass {
  _resolveFilename: (request: string, parent: unknown, isMain: boolean, options?: unknown) => string
  _extensions: Record<string, (module: {_compile: (code: string, file: string) => void}, file: string) => void>
  _nodeModulePaths: (directory: string) => string[]
  isBuiltin: (request: string) => boolean
  registerHooks?: typeof NodeModule.registerHooks
}

/** Node's module loader, whose internals the CommonJS loader replaces, and whose hooks the ES module loader adds. */
export const Module = createRequire(import.meta.url)('node:module') as ModuleClass

/**
 * How Node runs `file`: as a native ES module (an `.mts` file, or one in a package whose `package.json` sets
 * `"type": "module"`), as CommonJS, or as CommonJS when that `package.json` can't be read, with the problem.
 */
export type Format = {kind: 'module'; reason: string} | {kind: 'commonjs'} | {kind: 'unread'; problem: string}
export function moduleFormat(root: string, file: string): Format {
  if (file.endsWith('.mts')) return {kind: 'module', reason: 'it is an .mts file'}
  if (file.endsWith('.cts')) return {kind: 'commonjs'}
  const manifest = nearest(root, path.dirname(file), 'package.json')
  if (!manifest) return {kind: 'commonjs'}
  const relative = slash(path.relative(root, manifest))
  let parsed: unknown
  try {
    parsed = JSON.parse(withoutBom(readFileSync(manifest, 'utf8')))
  } catch (error) {
    return {kind: 'unread', problem: `${relative} cannot be read: ${describe(error)}`}
  }
  return typeof parsed === 'object' && parsed !== null && 'type' in parsed && parsed.type === 'module'
    ? {kind: 'module', reason: `${relative} sets "type": "module"`}
    : {kind: 'commonjs'}
}

/**
 * How repository sources name each other and their packages. Revisions are materialized without `node_modules`, so
 * packages resolve from the same relative location in the repository checkout, and never above it.
 */
export function resolution(root: string, checkout: string, options: ts.CompilerOptions) {
  return {
    bare: (request: string): boolean => !request.startsWith('.') && !path.isAbsolute(request) && !request.startsWith('file:'),
    /** Where a repository source sits in the checkout, whose `node_modules` its packages resolve from. */
    inCheckout: (file: string): string | undefined => {
      if (within(checkout, file)) return file
      if (within(root, file)) return path.join(checkout, path.relative(root, file))
      return undefined
    },
    /** The repository source `request` names as TypeScript resolves it: a `.js` specifier, an alias or a directory. */
    viaCompiler: (request: string, parent: string): string | undefined => {
      const resolved = ts.resolveModuleName(request, parent, options, ts.sys).resolvedModule?.resolvedFileName
      if (!resolved || resolved.endsWith('.d.ts') || !sourceFile.test(resolved)) return undefined
      const file = path.resolve(resolved)
      return within(root, file) && !file.split(path.sep).includes('node_modules') ? file : undefined
    },
    aliases: options.paths !== undefined || options.baseUrl !== undefined,
    /** Whether `file` is one of the application's own sources rather than an installed package. */
    source: (file: string): boolean => within(root, file) && !file.split(path.sep).includes('node_modules'),
  }
}

/**
 * The TypeScript sources the CommonJS loader compiles, by extension. An `.mts` file is an ES module that Node loads
 * itself; registering `.tsx` also lets `require('./view')` find `view.tsx`, as TypeScript would.
 */
const COMMONJS_SOURCES = ['.ts', '.tsx', '.cts']

/**
 * Loads repository TypeScript with the repository's own compiler, as CommonJS. Revisions are materialized without
 * `node_modules`, so packages resolve from the same relative location in the repository checkout, and never above it.
 * Without `compile`, only `require` resolution changes, and the ES module hooks compile each source as Node runs it.
 */
export function installLoader(root: string, checkout: string, options: ts.CompilerOptions, compile = true): () => void {
  const original = Module._resolveFilename
  const previous = new Map(COMMONJS_SOURCES.map(extension => [extension, Module._extensions[extension]]))
  const {bare, inCheckout, viaCompiler, aliases} = resolution(root, checkout, options)
  Module._resolveFilename = function (this: unknown, request, parent, isMain, resolveOptions) {
    const from = (parent as {filename?: string} | undefined)?.filename
    if (!from || Module.isBuiltin(request)) return original.call(this, request, parent, isMain, resolveOptions)
    if (bare(request)) {
      const own = request.startsWith('#')
      // Path aliases (tsconfig `paths`, or modules under `baseUrl`) and the package's own imports (`#config`) name
      // repository sources.
      if ((aliases || own) && within(root, from)) {
        const aliased = viaCompiler(request, from)
        if (aliased) return aliased
      }
      // As the revision's own package.json maps it, not the checkout's; failing that, as the checkout's does.
      let unmapped: unknown
      if (own && within(root, from)) {
        try {
          const resolved = original.call(this, request, parent, isMain, resolveOptions)
          if (within(root, resolved)) return resolved
        } catch (error) {
          unmapped = error
        }
      }
      const mapped = inCheckout(from)
      if (mapped) {
        const paths = Module._nodeModulePaths(path.dirname(mapped)).filter(directory => within(checkout, directory))
        try {
          return original.call(this, request, {id: mapped, filename: mapped, paths}, isMain, resolveOptions)
        } catch (error) {
          throw unmapped ?? error
        }
      }
      return original.call(this, request, parent, isMain, resolveOptions)
    }
    try {
      return original.call(this, request, parent, isMain, resolveOptions)
    } catch (error) {
      // ECMAScript-style specifiers (`./orders.service.js`) name TypeScript sources.
      const compiled = within(root, from) ? viaCompiler(request, from) : undefined
      if (compiled) return compiled
      throw error
    }
  }
  if (compile) {
    for (const extension of COMMONJS_SOURCES) {
      Module._extensions[extension] = (module, file) => {
        module._compile(transpile(root, file, options), file)
      }
    }
  }
  return () => {
    Module._resolveFilename = original
    if (!compile) return
    for (const [extension, handler] of previous) {
      if (handler) Module._extensions[extension] = handler
      else Reflect.deleteProperty(Module._extensions, extension)
    }
  }
}

/** Application code may print while it loads; stdout carries only the extraction. */
export async function quietly<T>(action: () => Promise<T>): Promise<T> {
  // eslint-disable-next-line @typescript-eslint/unbound-method -- kept to be put back, never called
  const write = process.stdout.write
  process.stdout.write = process.stderr.write.bind<typeof process.stdout.write>(process.stderr)
  try {
    return await action()
  } finally {
    process.stdout.write = write
  }
}
