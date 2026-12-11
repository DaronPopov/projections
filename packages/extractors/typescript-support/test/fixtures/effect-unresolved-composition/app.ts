import { Context, Effect, Layer } from "effect";

export class Database extends Context.Tag("orders/Database")<
  Database,
  { query: () => string }
>() {}

const DatabaseLive = Layer.succeed(Database, { query: () => "orders" });

// MissingLayer is never imported.
export const serve = Effect.provide(
  Database,
  Layer.merge(DatabaseLive, MissingLayer),
);
