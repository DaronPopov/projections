// Why a module the sources import didn't resolve, so a failure says what would make it resolve: installing the
// repository's dependencies supplies only an installed package, never a generated client, a file the sources import
// by path or declarations a JavaScript module doesn't have.
import ts from 'typescript'
import {
  TS_CANNOT_FIND_MODULE,
  TS_CANNOT_FIND_MODULE_RESOLUTION,
  TS_NO_DECLARATION_FILE,
  TS_NO_EXPORTED_MEMBER,
  TS_NO_EXPORTED_MEMBER_DEFAULT,
  TS_NO_EXPORTED_MEMBER_NAMED,
} from '../constants.js'
import {resolvedModule} from './untyped.js'

/** Cannot find module, or its declarations. */
const UNRESOLVED_MODULE = new Set([TS_CANNOT_FIND_MODULE, TS_CANNOT_FIND_MODULE_RESOLUTION])
/**
 * A module has no exported member (TS2305), or not one of that name (TS2724, a suggested name; TS2614, a default
 * export): what an installed client package gives before its client is generated, as `@prisma/client` does.
 */
const MISSING_MEMBER = new Set([TS_NO_EXPORTED_MEMBER, TS_NO_EXPORTED_MEMBER_DEFAULT, TS_NO_EXPORTED_MEMBER_NAMED])

/** A package whose types are generated into `node_modules` after it is installed. */
interface GeneratedClient {
  /** The modules the sources import it by, the package's and the generated output's. */
  modules: RegExp
  /** The installed package's own modules: when one of these doesn't resolve, the package isn't installed. */
  installed: RegExp
  /**
   * The directory (as the compiler names files) of the generated output that belongs with the installation a module
   * resolved to: beside the installed package, in the same `node_modules`.
   */
  output: (resolved: string) => string | undefined
  /** What it is, as a sentence names it. */
  client: string
  /** The step that generates it. */
  step: string
}

/** Where Prisma's installed client and its generated output sit, in the same `node_modules`. */
const PRISMA_INSTALLATION = /^(.*\/node_modules\/)(?:@prisma\/client|\.prisma\/client)\//u

/**
 * The generated clients known. Installed but not generated, they don't resolve, or resolve without the members the
 * sources import; an installation whose generated output the program loaded is generated, so a member missing from it
 * is the source's own mistake.
 */
const GENERATED_CLIENTS: readonly GeneratedClient[] = [
  {
    modules: /^(?:@prisma\/client|\.prisma\/client)(?:\/|$)/u,
    installed: /^@prisma\/client(?:\/|$)/u,
    output: resolved => {
      const modules = PRISMA_INSTALLATION.exec(resolved)?.[1]
      return modules && `${modules}.prisma/client/`
    },
    client: 'the Prisma client',
    step: '`prisma generate`',
  },
]

/** What a module that didn't resolve needs, as why and what to do: `because, so action`. */
export interface MissingModule {
  because: string
  action: string
}

const PREPARE_STEP = 'a prepare step (`.github/projections/environment.json`)'
const DEPENDENCIES: MissingModule = {because: "some modules didn't resolve", action: "install the repository's dependencies"}
const FILES: MissingModule = {
  because: 'modules the sources import by path are missing',
  action: `generate or build them in ${PREPARE_STEP}`,
}
const DECLARATIONS: MissingModule = {
  because: 'modules resolved to JavaScript without type declarations',
  action: 'install their `@types` packages, declare them in a `.d.ts` file or set `allowJs`',
}

/** The import or export declaration's module specifier a diagnostic is in, when it is in one. */
function specifierAt({file, start}: ts.Diagnostic): ts.StringLiteral | undefined {
  if (!file || start === undefined) return undefined
  const statement = file.statements.find(item => item.getStart(file) <= start && start < item.end)
  const specifier =
    statement && (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) ? statement.moduleSpecifier : undefined
  return specifier && ts.isStringLiteral(specifier) ? specifier : undefined
}

/** The module a diagnostic is about: the string literal it is at, else the import or export declaration it is in. */
function moduleAt(diagnostic: ts.Diagnostic): string | undefined {
  const {file, start, length} = diagnostic
  if (!file || start === undefined) return undefined
  const literal = /^(['"])(.*)\1$/su.exec(file.text.slice(start, start + (length ?? 0)))
  return literal ? literal[2] : specifierAt(diagnostic)?.text
}

/** Whether a specifier names a file by its path (`./generated/types`), which no install supplies. */
/** The module an unresolved-module error (TS2307, TS2792) names, read from the source rather than the message. */
export function unresolvedModule(diagnostic: ts.Diagnostic): string | undefined {
  return UNRESOLVED_MODULE.has(diagnostic.code) ? moduleAt(diagnostic) : undefined
}

const byPath = (specifier: string): boolean => /^\.{1,2}(?:\/|$)/u.test(specifier) || specifier.startsWith('/')

/**
 * Whether the installation of a generated client an error's import resolved to is generated: whether the error's
 * program loaded the generated output beside it. Another package's installation, generated or not, says nothing.
 */
function generatedFor(error: ts.Diagnostic, client: GeneratedClient, programs: readonly ts.Program[]): boolean {
  const {file} = error
  const specifier = specifierAt(error)
  const program = file && programs.find(item => item.getSourceFile(file.fileName) === file)
  const resolved = program && specifier && resolvedModule(program, specifier)?.resolvedFileName
  const output = resolved && client.output(resolved)
  return Boolean(output && program.getSourceFiles().some(source => source.fileName.startsWith(output)))
}

/**
 * The generated client a specifier names that isn't generated: one whose generated output didn't resolve, or whose
 * installation resolved without the member imported and without its generated output. When the installed package
 * itself didn't resolve, installing is the need.
 */
function ungenerated(
  error: ts.Diagnostic,
  specifier: string,
  unresolved: boolean,
  programs: readonly ts.Program[],
): GeneratedClient | undefined {
  const client = GENERATED_CLIENTS.find(item => item.modules.test(specifier))
  if (!client) return undefined
  if (unresolved) return client.installed.test(specifier) ? undefined : client
  return generatedFor(error, client, programs) ? undefined : client
}

/**
 * What a module an error says didn't resolve needs: declarations for a JavaScript module without them, a generated
 * client's generating step (even when it resolved without the members the sources import), a file imported by path
 * its generating or building step, and any other module an install. Undefined for an error about something else.
 */
function missingModule(error: ts.Diagnostic, programs: readonly ts.Program[]): MissingModule | undefined {
  if (error.code === TS_NO_DECLARATION_FILE) return DECLARATIONS
  const unresolved = UNRESOLVED_MODULE.has(error.code)
  if (!unresolved && !MISSING_MEMBER.has(error.code)) return undefined
  const specifier = moduleAt(error)
  const client = specifier === undefined ? undefined : ungenerated(error, specifier, unresolved, programs)
  if (client) return {because: `${client.client} isn't generated`, action: `run ${client.step} in ${PREPARE_STEP}`}
  if (!unresolved) return undefined
  if (specifier !== undefined && byPath(specifier)) return FILES
  return DEPENDENCIES
}

/**
 * What the modules the errors say didn't resolve need, each once, in the order the errors first say so. `programs`
 * are those the errors are of: whether a generated client is generated is decided in the program of the error.
 */
export function missingModules(errors: readonly ts.Diagnostic[], programs: readonly ts.Program[]): MissingModule[] {
  const needs = new Map<string, MissingModule>()
  for (const error of errors) {
    const need = missingModule(error, programs)
    if (need && !needs.has(need.because)) needs.set(need.because, need)
  }
  return [...needs.values()]
}
