import {readFileSync} from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import {slash} from './model.js'

/**
 * Whether a tsconfig `jsx` setting compiles JSX into function calls Node can run; the others leave it as written. (The
 * repository's compiler loads after this module, so its enums are read when called.)
 */
function runnableJsx(jsx: ts.JsxEmit | undefined): boolean {
  return jsx === ts.JsxEmit.React || jsx === ts.JsxEmit.ReactJSX || jsx === ts.JsxEmit.ReactJSXDev
}

/** The tsconfig name of a `jsx` setting that leaves JSX for another tool to compile. */
function keptJsxName(jsx: ts.JsxEmit | undefined): string | undefined {
  if (jsx === ts.JsxEmit.Preserve) return 'preserve'
  if (jsx === ts.JsxEmit.ReactNative) return 'react-native'
  return undefined
}

function containsJsx(node: ts.Node): boolean {
  if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) return true
  return ts.forEachChild(node, containsJsx) ?? false
}

/**
 * Why Node can't run `file` compiled with `options`, when it is a `.tsx` file whose JSX they leave as written (`preserve`,
 * `react-native` or no `jsx` setting), as a bundler would compile it; `undefined` when it can.
 */
function keptJsx(root: string, file: string, text: string, options: ts.CompilerOptions): string | undefined {
  if (!file.endsWith('.tsx') || runnableJsx(options.jsx)) return undefined
  if (!containsJsx(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX))) return undefined
  const config = typeof options.configFilePath === 'string' ? slash(path.relative(root, options.configFilePath)) : undefined
  return (
    `${slash(path.relative(root, file))} contains JSX, ${jsxSetting(config, options.jsx)}, so Node can't run it: set "jsx" to "react-jsx", "react-jsxdev" ` +
    'or "react" (with its "jsxImportSource" or "jsxFactory") in the tsconfig that loads the application, or name one that does with the tsconfig input'
  )
}

/** What `config` (the tsconfig that loads the application, if there is one) does with JSX under a `jsx` setting that keeps it. */
function jsxSetting(config: string | undefined, jsx: ts.JsxEmit | undefined): string {
  const kept = keptJsxName(jsx)
  if (kept) return `which ${config ?? 'the tsconfig'}'s "jsx": "${kept}" leaves for another tool to compile`
  if (config) return `but ${config} has no "jsx" setting to compile it with`
  return 'but no tsconfig.json sets "jsx" to compile it with'
}

/**
 * Compiles one repository TypeScript source (`.ts`, `.tsx`, `.mts` or `.cts`) on its own, JSX as the tsconfig's `jsx`,
 * `jsxImportSource` and `jsxFactory` say, or says why Node can't run the JSX they leave as written.
 */
export function transpile(root: string, file: string, options: ts.CompilerOptions): string {
  const text = readFileSync(file, 'utf8')
  const problem = keptJsx(root, file, text, options)
  if (problem) throw new Error(problem)
  return ts.transpileModule(text, {compilerOptions: options, fileName: file, reportDiagnostics: false}).outputText
}
