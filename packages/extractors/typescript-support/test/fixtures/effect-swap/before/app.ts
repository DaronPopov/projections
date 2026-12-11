import { Context, Effect, Layer } from "effect";

export class Database extends Context.Tag("orders/Database")<
  Database,
  { query: () => string }
>() {}

export const DatabaseLive = Layer.succeed(Database, { query: () => "live" });

export const serve = Effect.provide(Database, DatabaseLive);
export const refresh = Effect.provide(Database, DatabaseLive);
