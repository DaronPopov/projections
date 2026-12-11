import { Context, Effect, Layer } from 'effect'

class Database extends Context.Service<Database, { find: (id: string) => string }>()('fixture/Database') {}
class Orders extends Context.Service<Orders>()('fixture/Orders', {
  make: Effect.gen(function* () {
    const db = yield* Database
    return { find: db.find }
  }),
}) {}

const database = Layer.succeed(Database, { find: (id: string) => `order:${id}` })
const orders = Layer.effect(Orders, Orders.make).pipe(Layer.provide(database))
const program = Effect.gen(function* () {
  const service = yield* Orders
  return service.find('42')
})

console.log(await Effect.runPromise(Effect.provide(program, orders)))
