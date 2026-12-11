import { Context, Effect, Layer, pipe } from "effect";

export class Database extends Context.Tag("orders/Database")<
  Database,
  { query: () => string }
>() {}

// A standalone tag no Layer provides is still a service.
export class Clock extends Context.Tag("orders/Clock")<
  Clock,
  { now: () => number }
>() {}

export interface Mailer {
  send: (to: string) => void;
}
export const MailerTag = Context.GenericTag<Mailer>("orders/Mailer");
export const MailerLive = Layer.succeed(MailerTag, { send: () => undefined });

// Acquires a resource with a finalizer: the resource's scope, not how often the Layer is built.
const DatabaseLive = Layer.scoped(
  Database,
  Effect.acquireRelease(
    Effect.succeed({ query: () => "orders" }),
    () => Effect.void,
  ),
);

export class Orders extends Effect.Service<Orders>()("orders/Orders", {
  effect: Effect.gen(function* () {
    const database = yield* Database;
    return { list: database.query };
  }),
}) {}

export class Reports extends Effect.Service<Reports>()("orders/Reports", {
  effect: Effect.gen(function* () {
    const orders = yield* Orders;
    return { total: () => orders.list().length };
  }),
  dependencies: [Orders.Default],
}) {}

export class AppLayers {
  static readonly Live = Layer.merge(Orders.Default, MailerLive);
}

export const OrdersLive = Orders.Default.pipe(Layer.provide(DatabaseLive));

// At startup: built once and shared app-wide.
export const serve = Effect.provide(Orders, OrdersLive);

// In a bootstrap function the project calls once at startup.
function main() {
  return Effect.provide(Database, DatabaseLive);
}
main();

// In a handler, run on every request.
declare function listen(handler: (request: string) => Promise<unknown>): void;
listen((request) =>
  Effect.runPromise(
    pipe(Orders, Effect.provide(OrdersLive), Effect.as(request)),
  ),
);

export const isolated = Effect.provide(
  Database,
  DatabaseLive.pipe(Layer.fresh),
);

export const combined = Effect.provide(
  Database,
  Layer.merge(Layer.fresh(DatabaseLive), DatabaseLive),
);

// Inside one fresh memo map, the Layer both branches reach is still built once.
export const freshComposite = Effect.provide(
  Orders,
  Layer.fresh(Layer.merge(DatabaseLive, OrdersLive)),
);

// The same Default, reached twice, is one Layer.
export const twice = Effect.provide(
  Orders,
  Layer.merge(Orders.Default, Orders.Default).pipe(Layer.provide(DatabaseLive)),
);

export const reports = Effect.provide(
  Reports,
  Reports.Default.pipe(Layer.provide(DatabaseLive)),
);

export const app = Effect.provide(
  Orders,
  AppLayers.Live.pipe(Layer.provide(DatabaseLive)),
);

// A program's top-level code must never execute during static extraction.
throw new Error("Application executed during static extraction");
