import { Context, Effect, Layer } from "effect";

export class Database extends Context.Tag("orders/Database")<
  Database,
  { query: () => string }
>() {}

export interface Mailer {
  send: (to: string) => void;
}

// Two tags for one service type are two services, and a primitive's tag is keyed too.
export const Primary = Context.GenericTag<Mailer>("mail/Primary");
export const Secondary = Context.GenericTag<Mailer>("mail/Secondary");
export const Host = Context.GenericTag<string>("config/Host");

const PrimaryLive = Layer.succeed(Primary, { send: () => undefined });
const SecondaryLive = Layer.succeed(Secondary)({ send: () => undefined });
const HostLive = Layer.succeed(Host, "localhost");

export const mail = Effect.provide(
  Effect.void,
  Layer.mergeAll(PrimaryLive, SecondaryLive, HostLive),
);

const DatabaseLive = Layer.succeed(Database, { query: () => "orders" });

// A fresh Layer is built again each time it is reached, piped or not.
const FreshDatabase = Layer.fresh(DatabaseLive);
export const freshTwice = Effect.provide(
  Database,
  Layer.merge(FreshDatabase, FreshDatabase),
);

const PipedFresh = DatabaseLive.pipe(Layer.fresh);
export const pipedTwice = Effect.provide(
  Database,
  Layer.merge(PipedFresh, PipedFresh),
);

// A Layer composed of a fresh one is memoized, so reaching it twice builds the fresh one once.
const Composed = Layer.merge(FreshDatabase, HostLive);
export const composedTwice = Effect.provide(
  Database,
  Layer.merge(Composed, Composed),
);

// Each instance's property is a Layer of its own.
class Layers {
  live = Layer.succeed(Database, { query: () => "orders" });
}
const first = new Layers();
const second = new Layers();
export const instances = Effect.provide(
  Database,
  Layer.merge(first.live, second.live),
);

// A bootstrap called twice builds its Layers twice.
function bootstrap() {
  return Effect.provide(Database, DatabaseLive);
}
bootstrap();
bootstrap();
