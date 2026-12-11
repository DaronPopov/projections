import { Context, Effect, Layer } from "effect";

export class Database extends Context.Tag("orders/Database")<
  Database,
  { query: () => string }
>() {}

export const DatabaseTest = Layer.succeed(Database, { query: () => "test" });

export const serve = Effect.provide(Database, DatabaseTest);
export const refresh = Effect.provide(Database, DatabaseTest);
