import {builtinComparators} from './constants.js'

/** Whether `id` names a built-in comparator, a comparator file that ships with the CLI. */
function isBuiltinComparator(id: unknown): id is string {
  return typeof id === 'string' && (builtinComparators as readonly string[]).includes(id)
}

/**
 * A definition's or scenario's comparator names a custom comparator when it is a string (the comparator
 * file's path) or an object with `file`; an object without `file` is the default comparator. A built-in
 * comparator's ID is not a path: `builtinComparator` reads it.
 */
export function customComparator(comparator: unknown): {file: string; options?: unknown; sources?: string[]} | undefined {
  if (typeof comparator === 'string') return isBuiltinComparator(comparator) ? undefined : {file: comparator}
  if (typeof comparator === 'object' && comparator !== null && 'file' in comparator && typeof comparator.file === 'string') {
    return comparator as {file: string; options?: unknown; sources?: string[]}
  }
  return undefined
}

/**
 * The built-in comparator a definition names, by its ID (`"comparator": "api-compatibility"`) or as
 * `{builtin, options?}`: a comparator file that ships with the CLI, which runs like a custom one.
 */
export function builtinComparator(comparator: unknown): {builtin: string; options?: unknown} | undefined {
  if (isBuiltinComparator(comparator)) return {builtin: comparator}
  if (typeof comparator === 'object' && comparator !== null && 'builtin' in comparator && isBuiltinComparator(comparator.builtin)) {
    return 'options' in comparator ? {builtin: comparator.builtin, options: comparator.options} : {builtin: comparator.builtin}
  }
  return undefined
}

/**
 * The comparator file the rules interpreter runs for a definition's comparator: a custom comparator's (`id` its path)
 * or a built-in comparator's (`id` its ID), with its options; `undefined` for the default comparator. `id` is what a
 * comparison records as its comparator's ID.
 */
export function rulesComparator(comparator: unknown): {id: string; builtin: boolean; options?: unknown} | undefined {
  const builtin = builtinComparator(comparator)
  if (builtin) return {id: builtin.builtin, builtin: true, ...(builtin.options === undefined ? {} : {options: builtin.options})}
  const custom = customComparator(comparator)
  if (custom) return {id: custom.file, builtin: false, ...(custom.options === undefined ? {} : {options: custom.options})}
  return undefined
}

/** Whether a path names a comparator file: `<name>.comparator.yaml` or `<name>.comparator.yml`. */
export function isComparatorFile(path: string): boolean {
  return path.endsWith('.comparator.yaml') || path.endsWith('.comparator.yml')
}
