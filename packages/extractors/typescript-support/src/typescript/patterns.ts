// Node's subpath patterns (`"./*": "./src/*.ts"`) as the TypeScript API extractor matches them against files.
// The Rust statement of these rules (`src/manifest`), which `projections explore` calls, runs the same cases
// (conformance/).

import {endsWithAny, rules} from './rules.js'

/** Directories of tests and tooling, whose files a pattern doesn't expose as API. */
const TOOLING = new Set(rules.patterns.tooling)

/**
 * The text the `*`s of `pattern` stand for in `file`, both `/`-separated, if it matches. As in Node's subpath patterns,
 * every `*` stands for the same text, which may span directories.
 */
export function patternMatch(pattern: string, file: string): string | undefined {
  const pieces = pattern.split('*')
  if (pieces.length < 2) return undefined
  const [first, last] = [pieces[0] ?? '', pieces.at(-1) ?? '']
  const fixed = pieces.join('').length
  if (file.length <= fixed || !file.startsWith(first) || !file.endsWith(last)) return undefined
  const extra = file.length - fixed
  if (extra % (pieces.length - 1)) return undefined
  const star = file.slice(first.length, first.length + extra / (pieces.length - 1))
  return pieces.join(star) === file ? star : undefined
}

/**
 * Whether a file a pattern matched is one the package exposes: not a test, nor in a tests or tooling directory below
 * the directory the pattern's fixed start names.
 */
export function exposed(pattern: string, file: string): boolean {
  const start = pattern.slice(0, pattern.indexOf('*'))
  const directories = file
    .slice(start.lastIndexOf('/') + 1)
    .split('/')
    .slice(0, -1)
  const name = file.slice(file.lastIndexOf('/') + 1)
  return !rules.patterns.testInfixes.some(infix => name.includes(infix)) && !directories.some(directory => TOOLING.has(directory))
}

const declaration = (path: string): boolean => endsWithAny(path, rules.extensions.declaration)

/** The module a declaration file declares (`one.d.ts` declares `one.js`), if it is one. */
function declared(file: string): string | undefined {
  for (const [suffix = '', module = ''] of rules.patterns.declares) {
    if (file.endsWith(suffix)) return `${file.slice(0, -suffix.length)}${module}`
  }
  return undefined
}

/**
 * The text the `*`s of `pattern` stand for in `file` when the package exposes it through the pattern, as TypeScript
 * resolves the specifiers the pattern maps: a declaration file through the module it declares (`types/*` reaches
 * `types/one.d.ts` as `one.js`, `lib/*.js` as `one`), unless the pattern is one of declarations (`*.d.ts`), so a
 * pattern of sources (`*.ts`) doesn't catch one.
 */
export function patternStar(pattern: string, file: string): string | undefined {
  if (!exposed(pattern, file)) return undefined
  if (!declaration(file) || declaration(pattern)) return patternMatch(pattern, file)
  const module = declared(file)
  return module === undefined ? undefined : patternMatch(pattern, module)
}

/**
 * The files of `files` a pattern exposes, each with the text its `*`s stand for, in the files' order. Where a module
 * and its declaration both match with the same text, the declaration alone: it is what TypeScript resolves the
 * specifier to.
 */
export function patternMatches(pattern: string, files: readonly string[]): {star: string; file: string}[] {
  const matched = files.flatMap(file => {
    const star = patternStar(pattern, file)
    return star === undefined ? [] : [{star, file}]
  })
  const declarations = new Set(matched.filter(({file}) => declaration(file)).map(({star}) => star))
  return matched.filter(({star, file}) => declaration(file) || !declarations.has(star))
}
