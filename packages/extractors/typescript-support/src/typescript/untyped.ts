// Modules that resolved to JavaScript without declarations, which TypeScript types as an implicit `any` without
// `noImplicitAny`: a name imported from one is `any`, not a type that didn't resolve.
import ts from 'typescript'

/** Whether a module specifier resolved to JavaScript without declarations, which the compiler doesn't read. */
export type UntypedModule = (specifier: ts.StringLiteralLike) => boolean

const SCRIPTS = new Set(['.js', '.jsx', '.mjs', '.cjs'])

/**
 * Whether a module specifier in `program` resolved to JavaScript without declarations that the compiler doesn't read
 * (as it does with `allowJs`, within `maxNodeModuleJsDepth`), when `program` types such a
 * module as an implicit `any`: without `noImplicitAny`, which `strict` turns on. The compiler keeps how it resolved
 * each specifier: on the program from TypeScript 5.3, on the source file before.
 */
export function untypedModules(program: ts.Program): UntypedModule | undefined {
  const options = program.getCompilerOptions()
  if (options.noImplicitAny ?? options.strict ?? false) return undefined
  return specifier => {
    const {extension, resolvedFileName} = resolvedModule(program, specifier) ?? {}
    // With `allowJs` the compiler may read the JavaScript itself, exports and JSDoc types: that module is typed.
    return extension !== undefined && SCRIPTS.has(extension) && (resolvedFileName === undefined || !program.getSourceFile(resolvedFileName))
  }
}

/**
 * What a module specifier in `program` resolved to, as the compiler keeps it: on the program from TypeScript 5.3, on
 * the source file before. Undefined when it didn't resolve.
 */
export function resolvedModule(program: ts.Program, specifier: ts.StringLiteralLike): Resolution['resolvedModule'] {
  const source = specifier.getSourceFile()
  const mode = ts.getModeForUsageLocation(source, specifier, program.getCompilerOptions())
  const found = resolving(program)
    ? program.getResolvedModule(source, specifier.text, mode)
    : cached(source)
      ? source.resolvedModules.get(specifier.text, mode)
      : undefined
  return found?.resolvedModule
}

/** A specifier's resolution as the compiler keeps it. */
interface Resolution {
  resolvedModule?: {extension?: string; resolvedFileName?: string}
}

/** TypeScript 5.3 and later keep resolutions on the program. */
function resolving(program: ts.Program): program is ts.Program & {
  getResolvedModule: (source: ts.SourceFile, name: string, mode: ts.ResolutionMode) => Resolution | undefined
} {
  return typeof Reflect.get(program, 'getResolvedModule') === 'function'
}

/** Earlier versions keep them on each source file. */
function cached(source: ts.SourceFile): source is ts.SourceFile & {
  resolvedModules: {get: (name: string, mode: ts.ResolutionMode) => Resolution | undefined}
} {
  const cache: unknown = Reflect.get(source, 'resolvedModules')
  return typeof cache === 'object' && cache !== null && typeof Reflect.get(cache, 'get') === 'function'
}
