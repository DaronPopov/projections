import ts from 'typescript'

// What `package.json` `typesVersions` maps a public subpath to, as the compiler reads it.

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The `[major, minor, patch]` a version or partial version (`5`, `5.4`) names, missing parts `undefined`. */
const versionParts = (text: string): (number | undefined)[] | undefined =>
  /^v?(\d+)(?:\.(\d+|[x*]))?(?:\.(\d+|[x*]))?$/u
    .exec(text)
    ?.slice(1, 4)
    .map(part => (part && /\d/u.test(part) ? Number(part) : undefined))

/** Whether the compiler's version satisfies a `typesVersions` range (`>=5.0`, `<4.8 || >=5`, `*`), as the compiler reads one. */
export function inRange(range: string, version: string): boolean {
  const current = versionParts(version)?.map(part => part ?? 0) ?? [0, 0, 0]
  return range.split('||').some(alternative =>
    alternative
      .trim()
      .split(/\s+/u)
      .every(comparator => {
        if (comparator === '' || comparator === '*' || comparator === 'x') return true
        const [, operator = '', text = ''] = /^([<>]=?|=)?(.*)$/u.exec(comparator) ?? []
        const parts = versionParts(text)
        if (!parts) return false
        const order = parts.reduce<number>(
          (found, part, index) => found || (part === undefined ? 0 : Math.sign((current[index] ?? 0) - part)),
          0,
        )
        return operator === '>='
          ? order >= 0
          : operator === '>'
            ? order > 0
            : operator === '<='
              ? order <= 0
              : operator === '<'
                ? order < 0
                : order === 0
      }),
  )
}

/**
 * What `typesVersions` maps a subpath to (`"*": ["src/*"]`), relative to the package, as the compiler maps it: the
 * first table whose range the compiler's version satisfies, an exact key before a pattern, and of patterns the one
 * with the longest prefix. The root subpath is the package's `types` (or `typings`) file.
 */
export function typesVersionTargets(manifest: Record<string, unknown>, subpath: string): string[] {
  const versions = manifest.typesVersions
  if (!isRecord(versions)) return []
  const paths = Object.entries(versions).find(([range]) => inRange(range, ts.version))?.[1]
  if (!isRecord(paths)) return []
  const declared = manifest.types ?? manifest.typings
  const request = subpath === '.' ? (typeof declared === 'string' ? declared : 'index.d.ts').replace(/^\.\//u, '') : subpath.slice(2)
  let best: {targets: unknown[]; star: string; prefix: number} | undefined
  for (const [pattern, mapped] of Object.entries(paths)) {
    if (!Array.isArray(mapped)) continue
    const [head = '', tail, ...more] = pattern.split('*')
    if (tail === undefined) {
      if (pattern === request) {
        best = {targets: mapped, star: '', prefix: Infinity}
        break
      }
    } else if (!more.length && request.length >= head.length + tail.length && request.startsWith(head) && request.endsWith(tail)) {
      if (!best || head.length > best.prefix) {
        best = {targets: mapped, star: request.slice(head.length, request.length - tail.length), prefix: head.length}
      }
    }
  }
  const star = best?.star ?? ''
  return (best?.targets ?? []).filter(target => typeof target === 'string').map(target => target.replaceAll('*', star))
}
