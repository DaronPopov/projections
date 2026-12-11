import {readFileSync} from 'node:fs'

/**
 * Plain protocol-v0 extraction pairs, for unit tests, the shared browser test
 * bed and host demos. `orders` exercises every card feature (keyed, stacked,
 * collection, optional and runtime links, add, remove, lifetime change);
 * `scoring` inserts a normalizer into a constructor chain while a cache
 * becomes shared; `nestjs-orders` and `spring-orders` are real `nestjs-di` and
 * `spring-di` output for their sample applications; `wide` has seventeen
 * command handlers, injecting a shared context, a clock and a publisher, in one
 * layer, which wraps into rows, as one handler arrives and another's lifetime
 * changes; `forwarded-headers`, modelled on bitwarden/server#8917, appends a
 * registration to one service and inserts one between two of another's.
 */
export const scenarios = ['orders', 'scoring', 'nestjs-orders', 'spring-orders', 'wide', 'forwarded-headers']
export const fixtureUrl = (scenario, side) => new URL(`./fixtures/${scenario}-${side}.json`, import.meta.url)
export const loadPair = scenario => ({
  before: JSON.parse(readFileSync(fixtureUrl(scenario, 'before'), 'utf8')),
  after: JSON.parse(readFileSync(fixtureUrl(scenario, 'after'), 'utf8')),
})
/** The `orders` pair, one side at a time. */
export const loadFixture = side => loadPair('orders')[side]
