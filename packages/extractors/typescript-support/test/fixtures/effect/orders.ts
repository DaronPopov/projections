import {Context, Effect, Layer, pipe} from 'effect'

export class Database extends Context.Tag('Database')<Database, {query: () => string}>() {}

const DatabaseLive = Layer.scoped(
  Database,
  Effect.acquireRelease(Effect.succeed({query: () => 'orders'}), () => Effect.void),
)

export class Orders extends Effect.Service<Orders>()('Orders', {
  effect: Effect.gen(function* () {
    const database = yield* Database
    return {list: database.query}
  }),
}) {}

export const OrdersLive = Orders.Default.pipe(Layer.provide(DatabaseLive))
export const serve = Effect.provide(Orders, OrdersLive)
export const refresh = () => pipe(Orders, Effect.provide(OrdersLive))
export const isolated = Effect.provide(Database, DatabaseLive.pipe(Layer.fresh))

export const combined = Effect.provide(
  Database,
  Layer.merge(Layer.fresh(DatabaseLive), DatabaseLive),
)

// A program's top-level code must never execute during static extraction.
throw new Error('Application executed during static extraction')
