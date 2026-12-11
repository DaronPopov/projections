import { Context, Effect, Layer, pipe } from "effect";

export class Database extends Context.Service<
  Database,
  { query: () => string }
>()("orders/Database") {}

// A standalone tag no Layer provides is still a service.
export class Clock extends Context.Service<Clock, { now: () => number }>()(
  "orders/Clock",
) {}

// A reference has a default, so no Layer has to provide it: it is not a service in the graph.
export const FeatureFlag = Context.Reference<boolean>("orders/FeatureFlag", {
  defaultValue: () => false,
});

export interface Mailer {
  send: (to: string) => void;
}
export const MailerTag = Context.Service<Mailer>("orders/Mailer");
export const MailerLive = Layer.succeed(MailerTag, { send: () => undefined });

// Acquires a resource with a finalizer: `Layer.effect` closes the scope its effect requires.
const DatabaseLive = Layer.effect(
  Database,
  Effect.acquireRelease(
    Effect.succeed({ query: () => "orders" }),
    () => Effect.void,
  ),
);

export class Orders extends Context.Service<Orders>()("orders/Orders", {
  make: Effect.gen(function* () {
    const database = yield* Database;
    return { list: database.query };
  }),
}) {
  static readonly layer = Layer.effect(Orders, Orders.make);
}

export class Reports extends Context.Service<Reports>()("orders/Reports", {
  make: Effect.gen(function* () {
    const orders = yield* Orders;
    return { total: () => orders.list().length };
  }),
}) {
  static readonly layerNoDeps = Layer.effect(Reports, Reports.make);
  static readonly layer = this.layerNoDeps.pipe(Layer.provide(Orders.layer));
}

export class AppLayers {
  static readonly Live = Layer.merge(Orders.layer, MailerLive);
}

export const OrdersLive = Orders.layer.pipe(Layer.provide(DatabaseLive));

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

// Built apart from any Layer the program already built.
export const localized = Effect.provide(Database, DatabaseLive, {
  local: true,
});

export const combined = Effect.provide(
  Database,
  Layer.merge(Layer.fresh(DatabaseLive), DatabaseLive),
);

// Inside one fresh memo map, the Layer both branches reach is still built once.
export const freshComposite = Effect.provide(
  Orders,
  Layer.fresh(Layer.merge(DatabaseLive, OrdersLive)),
);

// The same Layer, reached twice, is one Layer.
export const twice = Effect.provide(
  Orders,
  Layer.merge(Orders.layer, Orders.layer).pipe(Layer.provide(DatabaseLive)),
);

export const reports = Effect.provide(
  Reports,
  Reports.layer.pipe(Layer.provide(DatabaseLive)),
);

export const app = Effect.provide(
  Orders,
  AppLayers.Live.pipe(Layer.provide(DatabaseLive)),
);

// A program's top-level code must never execute during static extraction.
throw new Error("Application executed during static extraction");
