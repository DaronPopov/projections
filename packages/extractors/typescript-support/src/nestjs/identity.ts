import {compareIds} from '../values.js'
import {classIdentities, type ClassOrigins} from './classes.js'
import {declaredImportsOf} from './metadata.js'
import {className, generatedTokens, isMixin, moduleName, packaged, withoutRandomParts} from './generated.js'
import type {NestModule, Token} from './model.js'

export type TokenIdentities = ReturnType<typeof tokenIdentities>

/**
 * Stable token identities: class tokens as {@link classIdentities} names them among the `kept` tokens, string tokens
 * by value and symbol tokens by description; a token Nest makes up on every boot as {@link generatedTokens} names it.
 */
export function tokenIdentities(modules: NestModule[], origins: ClassOrigins, kept: unknown[] = []) {
  const symbols = new Map<string, unknown[]>()
  for (const module of modules) {
    for (const wrapper of [...module.providers.values(), ...module.controllers.values()]) {
      const token = wrapper.token
      if (typeof token === 'symbol') {
        const list = symbols.get(token.description ?? '') ?? []
        if (!list.includes(token)) list.push(token)
        symbols.set(token.description ?? '', list)
      }
    }
  }
  // A mixin is named apart from other classes, so it never renames one that shares its declared name.
  const classId = classIdentities(
    kept.filter(token => !isMixin(token)),
    origins,
  )
  const symbolId = (token: symbol): string => {
    const list = symbols.get(token.description ?? '') ?? [token]
    return `symbol:${token.description ?? ''}${list.length > 1 ? `#${list.indexOf(token) + 1}` : ''}`
  }
  const ordinaryId = (token: Token): string => {
    if (typeof token === 'function') return `class:${classId(token)}`
    if (typeof token === 'symbol') return symbolId(token)
    return `string:${String(token)}`
  }
  const generated = generatedTokens(modules, origins, ordinaryId)
  const tokenLabel = (token: Token): string => {
    const label = generated.labels.get(token)
    if (label !== undefined) return label
    if (typeof token === 'function') return className(token) || '<anonymous class>'
    if (typeof token === 'symbol') return token.toString()
    // A random part of a token no module registers.
    return withoutRandomParts(token, '*') ?? String(token)
  }
  const tokenId = (token: Token): string => {
    const id = generated.ids.get(token)
    if (id !== undefined) return id
    if (isMixin(token)) return `class:${packaged(className(token), token, origins)}`
    // A random part of a string token no module registers.
    if (typeof token === 'string') return `string:${tokenLabel(token)}`
    return ordinaryId(token)
  }
  const tokenKind = (token: Token): string => (typeof token === 'function' ? 'class' : typeof token === 'symbol' ? 'symbol' : 'string')
  return {tokenLabel, tokenId, tokenKind}
}

/**
 * Module identities: the class name. A module class imported with several dynamic
 * configurations (`TypeOrmModule.forFeature`) is told apart by what does not
 * depend on scan order: the modules that import it, then what it provides, and
 * only then its position.
 */
export function moduleKeys(modules: NestModule[], coreProviders: Set<unknown>, tokenLabel: (token: Token) => string) {
  const keys = new Map<NestModule, string>()
  const byModuleName = new Map<string, NestModule[]>()
  for (const module of modules) byModuleName.set(moduleName(module), [...(byModuleName.get(moduleName(module)) ?? []), module])
  const importers = (module: NestModule): string =>
    [
      ...new Set(
        modules
          .filter(
            other => other !== module && other.imports.has(module) && (!module.isGlobal || declaredImportsOf(other).has(module.metatype)),
          )
          .map(other => moduleName(other)),
      ),
    ]
      .toSorted(compareIds)
      .join('+')
  const provided = (module: NestModule): string =>
    [...module.providers.values()]
      .filter(wrapper => wrapper.token !== module.metatype && !coreProviders.has(wrapper.token))
      .map(wrapper => tokenLabel(wrapper.token))
      .toSorted(compareIds)
      .join(',')
  for (const [name, group] of byModuleName) {
    if (group.length === 1) {
      keys.set(group[0]!, name)
      continue
    }
    const named = group.map(module => `${name}@${importers(module)}`)
    const distinct = named.map((key, index) =>
      named.filter(other => other === key).length === 1 ? key : `${key}:${provided(group[index]!)}`,
    )
    const counts = new Map<string, number>()
    distinct.forEach((key, index) => {
      const count = (counts.get(key) ?? 0) + 1
      counts.set(key, count)
      keys.set(group[index]!, distinct.filter(other => other === key).length === 1 ? key : `${key}#${count}`)
    })
  }
  return keys
}
