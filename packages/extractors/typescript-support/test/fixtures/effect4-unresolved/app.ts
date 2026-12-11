import { Effect, Layer } from "effect";

// Database is declared in tags.ts, but this module forgot to import it.
export const DatabaseLive = Layer.succeed(Database, { query: () => "orders" });

export const serve = Effect.provide(Effect.void, DatabaseLive);
