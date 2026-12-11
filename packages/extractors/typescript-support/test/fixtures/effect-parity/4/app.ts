import { Context, Effect, Layer } from "effect";

// Effect 4 declares the same tag with Context.Service.
export class Database extends Context.Service<
  Database,
  { query: () => string }
>()("orders/Database") {}

export class Orders extends Context.Service<
  Orders,
  { list: () => string }
>()("orders/Orders") {}

export const DatabaseLive = Layer.succeed(Database, { query: () => "orders" });

export const OrdersLive = Layer.effect(
  Orders,
  Effect.gen(function* () {
    const database = yield* Database;
    return { list: database.query };
  }),
);

export const serve = Effect.provide(
  Orders,
  OrdersLive.pipe(Layer.provide(DatabaseLive)),
);
