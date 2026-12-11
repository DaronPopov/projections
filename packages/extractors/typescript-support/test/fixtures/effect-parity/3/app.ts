import { Context, Effect, Layer } from "effect";

// Effect 3 declares a tag with Context.Tag.
export class Database extends Context.Tag("orders/Database")<
  Database,
  { query: () => string }
>() {}

export class Orders extends Context.Tag("orders/Orders")<
  Orders,
  { list: () => string }
>() {}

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
