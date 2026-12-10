import {isBuiltin} from 'node:module'
import {fileURLToPath, pathToFileURL} from 'node:url'
import ts from 'typescript'
import {Module, moduleFormat, resolution} from './loader.js'
import {transpile} from './transpile.js'
import {packageOf} from './classes.js'
import {sourceFile, within} from './model.js'

/** The Node.js releases whose `module.registerHooks` loads an application that runs as native ES modules. */
export const MODULE_HOOKS = 'Node.js 22.15 or newer'

/**
 * Loads repository TypeScript with the repository's own compiler as Node runs it: each source as a native ES module
 * or as CommonJS by its extension and its package's `"type"`, through `module.registerHooks`, which reaches both
 * `import` and `require`. `options` are the CommonJS ones {@link compilerOptions} gives; an ES module keeps its
 * `import`, `export`, `import.meta` and top-level `await`. `loaded` lists each source it compiled, each of the
 * application's own ES modules in JavaScript and each package file loaded as an ES module, as its URL.
 * `undefined` when this Node.js has no `registerHooks`.
 *
 * For an application that runs as CommonJS (`application: 'commonjs'`), whose `require` calls the CommonJS loader
 * resolves and compiles ({@link installLoader}), they resolve only its sources' `import`s: those of its `.mts`
 * sources, which Node loads as ES modules itself, and of what they import. They compile whatever Node loads rather
 * than requires, and list it in `loaded` as for an ES module application.
 */
export function installModuleHooks(
  root: string,
  checkout: string,
  options: ts.CompilerOptions,
  application: 'module' | 'commonjs' = 'module',
): {restore: () => void; loaded: string[]} | undefined {
  if (typeof Module.registerHooks !== 'function') return undefined
  const {bare, inCheckout, viaCompiler, aliases, source} = resolution(root, checkout, options)
  const module: ts.CompilerOptions = {...options, module: ts.ModuleKind.ESNext}
  const file = (url: string | undefined): string | undefined => (url?.startsWith('file:') ? fileURLToPath(url) : undefined)
  const everything = application === 'module'
  const loaded: string[] = []
  const hooks = Module.registerHooks({
    resolve(specifier, context, nextResolve) {
      const from = file(context.parentURL)
      if (!from || isBuiltin(specifier)) return nextResolve(specifier, context)
      // A CommonJS application's `require` calls are the CommonJS loader's; its sources' `import`s, of `.mts` sources
      // and what they import, are these hooks'.
      if (!everything && !(source(from) && context.conditions.includes('import'))) return nextResolve(specifier, context)
      const found = (resolved: string) => ({url: pathToFileURL(resolved).href, shortCircuit: true})
      // Packages resolve inside the checkout, for the application and the packages installed there alike.
      const inside = (resolved: {url: string}): typeof resolved => {
        const target = file(resolved.url)
        if (target && !within(checkout, target) && !within(root, target)) {
          throw Object.assign(
            new Error(
              `Cannot find package '${specifier}' imported from ${from}: it resolves to ${target}, outside the repository checkout`,
            ),
            {code: 'ERR_MODULE_NOT_FOUND'},
          )
        }
        return resolved
      }
      if (!source(from)) {
        return bare(specifier) && within(checkout, from) ? inside(nextResolve(specifier, context)) : nextResolve(specifier, context)
      }
      if (bare(specifier)) {
        const own = specifier.startsWith('#')
        // Path aliases (tsconfig `paths`, or modules under `baseUrl`) and the package's own imports (`#config`) name
        // repository sources.
        const aliased = aliases || own ? viaCompiler(specifier, from) : undefined
        if (aliased) return found(aliased)
        const mapped = inCheckout(from)
        const fromCheckout = () => inside(nextResolve(specifier, mapped ? {...context, parentURL: pathToFileURL(mapped).href} : context))
        if (!own) return fromCheckout()
        // As the revision's own package.json maps it, not the checkout's; failing that, as the checkout's does.
        let unmapped: unknown
        try {
          const resolved = nextResolve(specifier, context)
          if (within(root, file(resolved.url) ?? '')) return resolved
        } catch (error) {
          unmapped = error
        }
        try {
          return fromCheckout()
        } catch (error) {
          throw unmapped ?? error
        }
      }
      try {
        return nextResolve(specifier, context)
      } catch (error) {
        // ECMAScript-style specifiers (`./orders.service.js`), and the extensionless or directory ones TypeScript
        // accepts, name TypeScript sources.
        const compiled = viaCompiler(specifier, from)
        if (compiled) return found(compiled)
        throw error
      }
    },
    load(url, context, nextLoad) {
      const compiled = file(url)
      if (!compiled) return nextLoad(url, context)
      if (!source(compiled)) {
        // A package's ES modules are listed too, so its classes are known as the package's.
        const loadedPackage = nextLoad(url, context)
        if (loadedPackage.format === 'module' && packageOf(compiled) && !loaded.includes(url)) loaded.push(url)
        return loadedPackage
      }
      if (!sourceFile.test(compiled) || compiled.endsWith('.d.ts')) {
        // The application's own JavaScript needs no compiling, but its classes are the application's too.
        const plain = nextLoad(url, context)
        if (plain.format === 'module' && !loaded.includes(url)) loaded.push(url)
        return plain
      }
      const format = moduleFormat(root, compiled).kind === 'module' ? 'module' : 'commonjs'
      const text = transpile(root, compiled, format === 'module' ? module : options)
      if (!loaded.includes(url)) loaded.push(url)
      return {format, source: text, shortCircuit: true}
    },
  })
  return {restore: () => hooks.deregister(), loaded}
}
