import type {Entity} from '@githubnext/projections-schemas'
import {text, typeOf} from './composition.js'

/** The tag of an anonymous Effect service, which names it in place of its type (`__type`, `__object`). */
export function anonymousEffectTag(entity: Entity | undefined): string | undefined {
  const type = typeOf(entity)
  if (entity?.kind !== 'service' || entity.data?.tokenKind !== 'effect-tag') return undefined
  return type === '__type' || type === '__object' ? text(entity.data.token) : undefined
}

/** The tags of the anonymous Effect services among `entities`. */
export function anonymousEffectTags(entities: Iterable<Entity>): string[] {
  return [...entities].flatMap(entity => anonymousEffectTag(entity) ?? [])
}

/** A tag's last `count` parts. */
function endingOf(parts: readonly string[], count: number): string {
  return parts.slice(-count).join('/')
}

/** How many of a tag's last parts it takes to read differently from each of `others`: all of them when nothing does. */
function partsToTellApart(parts: readonly string[], others: readonly (readonly string[])[]): number {
  const counts = parts.map((_, index) => index + 1)
  return counts.find(count => others.every(other => endingOf(other, count) !== endingOf(parts, count))) ?? parts.length
}

/**
 * How anonymous Effect services read, by tag: each tag's last part, as cards do for named types (`billing/Cache` reads
 * `Cache`), unless another of `tags` ends the same. Then it keeps as many leading parts as it takes to read differently
 * (`billing/Cache` and `search/Cache`), or the whole tag when that never does or its last part is empty. Empty parts
 * count, so `Cache` and `/Cache` still read differently. A comparison passes both revisions' tags, so a service reads the
 * same on each side.
 */
export function effectTagNames(tags: Iterable<string>): Map<string, string> {
  const split = new Map([...new Set(tags)].map(tag => [tag, tag.split('/')]))
  const names = new Map<string, string>()
  for (const [tag, parts] of split) {
    const others = [...split].flatMap(([other, otherParts]) => (other === tag ? [] : [otherParts]))
    names.set(tag, parts.at(-1) ? endingOf(parts, partsToTellApart(parts, others)) : tag)
  }
  return names
}
