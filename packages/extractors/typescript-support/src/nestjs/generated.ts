import type {ClassOrigins} from './classes.js'
import type {NestModule} from './model.js'

/**
 * A class name Nest makes up on every boot: `mixin()` renames the class it is given to 21 random hex digits (Nest's
 * `randomStringGenerator`), as `@nestjs/bullmq`'s `registerQueue` does with each queue's options holder.
 */
const RANDOM_NAME = /^[\da-f]{21}$/u
/**
 * A random part of a string token, made up on every boot: Nest's 21 hex digits (a ConfigurableModuleBuilder without a
 * `moduleName` names its options token `CONFIGURABLE_MODULE_OPTIONS[<digits>]`) or a UUID (`@nestjs/config` names an
 * unnamed configuration factory's token `CONFIGURATION(<uuid>)`).
 */
const RANDOM_PART = /(?<![\da-z])(?:[\da-f]{21}|[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12})(?![\da-z])/gu
/** The name a class was declared with, from its source text (`class QueueOptionsHolder {`; none in `class extends Base {`). */
const DECLARED_CLASS = /^class\s+(?!extends(?![\p{ID_Continue}$\u200C\u200D]))([\p{ID_Start}$_][\p{ID_Continue}$\u200C\u200D]*)/u

/** Whether a token is a class `mixin()` renamed at random. */
export function isMixin(token: unknown): token is (...args: never[]) => unknown {
  return typeof token === 'function' && RANDOM_NAME.test(token.name)
}

/** A class's name; for a {@link isMixin mixin}, the name it was declared with (`<mixin>` when it had none). */
export function className(value: {name: string}): string {
  if (!isMixin(value)) return value.name
  return DECLARED_CLASS.exec(Function.prototype.toString.call(value))?.[1] ?? '<mixin>'
}

/** A module's name: its class's, as {@link className} names it. */
export function moduleName(module: NestModule): string {
  return typeof module.metatype === 'function' ? className(module.metatype) : module.name
}

/** A class's name with the package it comes from, if any (`Name@<package>`), as `classIdentities` writes it. */
export function packaged(name: string, token: unknown, origins: ClassOrigins): string {
  const owner = origins.packages.get(token)
  return owner ? `${name}@${owner}` : name
}

/** The string token with its random parts (see {@link RANDOM_PART}) replaced, or undefined when it has none. */
export function withoutRandomParts(token: unknown, replacement: string): string | undefined {
  if (typeof token !== 'string') return undefined
  const replaced = token.replaceAll(RANDOM_PART, replacement)
  return replaced === token ? undefined : replaced
}

/** The tokens a module registers, providers then controllers, each once. */
function registeredTokens(module: NestModule): Set<unknown> {
  return new Set([...module.providers.values(), ...module.controllers.values()].map(wrapper => wrapper.token))
}

/** Whether any of the modules already gives a token the ID. */
function usedIn(modules: NestModule[], taken: Map<NestModule, Set<string>>, id: string): boolean {
  return modules.some(module => taken.get(module)?.has(id))
}

/**
 * Labels and IDs for the tokens Nest makes up on every boot, from what doesn't change: a {@link isMixin mixin} by the
 * name it was declared with (and its package, as `classIdentities` names a package's class), a string token with
 * its random part replaced by the name of the first module that registers it
 * (`CONFIGURABLE_MODULE_OPTIONS[QueueModule]`). Several alike in the module that first registers them are numbered
 * `#1`, `#2` in the order it registers them, so another configuration of a dynamic module never renumbers this one's.
 * An ID is never one that a module registering the token already uses, for an `ordinaryId` token (a class declared
 * with a mixin's name, say) or another generated one, so no two of a module's tokens share an ID.
 */
export function generatedTokens(modules: NestModule[], origins: ClassOrigins, ordinaryId: (token: unknown) => string) {
  const labels = new Map<unknown, string>()
  // Each generated token's base ID and the modules that register it, in the order they first appear.
  const bases = new Map<unknown, string>()
  const registrars = new Map<unknown, NestModule[]>()
  const taken = new Map<NestModule, Set<string>>()
  const twins = new Set<unknown>()
  for (const module of modules) {
    const used = new Set<string>()
    taken.set(module, used)
    const fresh = new Map<string, unknown[]>()
    for (const token of registeredTokens(module)) {
      const known = registrars.get(token)
      if (known) {
        known.push(module)
        continue
      }
      const label = isMixin(token) ? className(token) : withoutRandomParts(token, moduleName(module))
      if (label === undefined) {
        used.add(ordinaryId(token))
        continue
      }
      const base = typeof token === 'function' ? `class:${packaged(label, token, origins)}` : `string:${label}`
      labels.set(token, label)
      bases.set(token, base)
      registrars.set(token, [module])
      fresh.set(base, [...(fresh.get(base) ?? []), token])
    }
    for (const group of fresh.values()) if (group.length > 1) for (const token of group) twins.add(token)
  }
  const ids = new Map<unknown, string>()
  for (const [token, base] of bases) {
    const modulesOf = registrars.get(token) ?? []
    let count = 0
    let id = twins.has(token) ? `${base}#${++count}` : base
    while (usedIn(modulesOf, taken, id)) id = `${base}#${++count}`
    for (const module of modulesOf) taken.get(module)?.add(id)
    ids.set(token, id)
  }
  return {labels, ids}
}
