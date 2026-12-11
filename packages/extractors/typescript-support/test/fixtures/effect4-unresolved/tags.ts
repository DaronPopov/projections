import { Context } from "effect";

export class Database extends Context.Service<
  Database,
  { query: () => string }
>()("orders/Database") {}
