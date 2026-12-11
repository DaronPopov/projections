// Which tier each block of a grouped layout sits in (see `layoutDiGroups`), and each unit's layer in a layered one
// (`layerDepths`): ordered so arrows point down, from the units that construct to the units constructed.

/**
 * Each of `count` blocks' tier, from the top, given the arrows between them (`edges`, from one block's index to
 * another's): every block below each block with an arrow into it, as near the top as that allows (its longest path
 * from a block nothing points into). Blocks in a cycle (two modules that each construct the other's units) can't all
 * point down: they are ordered by index, which breaks the cycle, and only the arrows back up it point up. Blocks with
 * no arrows are in the top tier.
 */
export function blockTiers(count: number, edges: readonly (readonly [number, number])[]): number[] {
  const next = new Map<number, Set<number>>()
  for (let block = 0; block < count; block++) next.set(block, new Set())
  for (const [from, to] of edges) if (from !== to && to >= 0 && to < count) next.get(from)?.add(to)
  const order = topologicalOrder(count, next)
  const rank = new Map(order.map((block, index) => [block, index]))
  const tiers = new Map(order.map(block => [block, 0]))
  for (const block of order) {
    const tier = tiers.get(block) ?? 0
    for (const to of next.get(block) ?? []) {
      if ((rank.get(to) ?? 0) > (rank.get(block) ?? 0)) tiers.set(to, Math.max(tiers.get(to) ?? 0, tier + 1))
    }
  }
  return Array.from({length: count}, (_, block) => tiers.get(block) ?? 0)
}

/**
 * The blocks in an order every arrow follows, except those inside a cycle: the cycles (strongly connected components)
 * in topological order, each one's blocks by index; of two ready at once, the one holding the lowest index first.
 */
function topologicalOrder(count: number, next: ReadonlyMap<number, ReadonlySet<number>>): number[] {
  const components = cycles(count, next).map(members => members.toSorted((a, b) => a - b))
  const componentOf = new Map(components.flatMap((members, index) => members.map(block => [block, index] as const)))
  const into = new Map(components.map((_, index) => [index, 0]))
  const after = new Map(components.map((_, index) => [index, new Set<number>()]))
  for (const [from, targets] of next) {
    for (const to of targets) {
      const [a, b] = [componentOf.get(from) ?? 0, componentOf.get(to) ?? 0]
      const leads = after.get(a)
      if (a === b || !leads || leads.has(b)) continue
      leads.add(b)
      into.set(b, (into.get(b) ?? 0) + 1)
    }
  }
  const first = (component: number) => components[component]?.[0] ?? 0
  const ready = components.flatMap((_, index) => (into.get(index) === 0 ? [index] : [])).toSorted((a, b) => first(a) - first(b))
  const order: number[] = []
  for (let component = ready.shift(); component !== undefined; component = ready.shift()) {
    order.push(...(components[component] ?? []))
    for (const to of after.get(component) ?? []) {
      const left = (into.get(to) ?? 0) - 1
      into.set(to, left)
      if (left === 0) ready.push(to)
    }
    ready.sort((a, b) => first(a) - first(b))
  }
  return order
}

/** The blocks' strongly connected components (Tarjan's), each a list of blocks: a block in no cycle is one alone. */
function cycles(count: number, next: ReadonlyMap<number, ReadonlySet<number>>): number[][] {
  const index = new Map<number, number>()
  const low = new Map<number, number>()
  const stack: number[] = []
  const onStack = new Set<number>()
  const components: number[][] = []
  const lower = (block: number, value: number | undefined) => {
    if (value !== undefined) low.set(block, Math.min(low.get(block) ?? value, value))
  }
  // Iterative, so a long chain of blocks never overflows the call stack.
  for (let root = 0; root < count; root++) {
    if (index.has(root)) continue
    const work: {block: number; targets: Iterator<number>}[] = []
    const open = (block: number) => {
      index.set(block, index.size)
      low.set(block, index.size - 1)
      stack.push(block)
      onStack.add(block)
      work.push({block, targets: (next.get(block) ?? new Set<number>()).values()})
    }
    open(root)
    for (let top = work.at(-1); top !== undefined; top = work.at(-1)) {
      const step = top.targets.next()
      if (step.done !== true) {
        if (!index.has(step.value)) open(step.value)
        else if (onStack.has(step.value)) lower(top.block, index.get(step.value))
        continue
      }
      work.pop()
      const parent = work.at(-1)
      if (parent) lower(parent.block, low.get(top.block))
      if (low.get(top.block) !== index.get(top.block)) continue
      const members: number[] = []
      for (let member = stack.pop(); member !== undefined; member = member === top.block ? undefined : stack.pop()) {
        onStack.delete(member)
        members.push(member)
      }
      components.push(members)
    }
  }
  return components
}
