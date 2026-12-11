import {Context, Effect, Layer} from 'effect'

const Bridge = Context.Service<{status: string}>('fixture/Bridge')
const bridge = Layer.effect(Bridge, Effect.acquireRelease(Effect.succeed({status: 'ready'}), () => Effect.void))
const read = Effect.gen(function* () {
  return (yield* Bridge).status
})

export const deferred = read.pipe(Effect.provide(bridge))
export const startup = Effect.runPromise(Effect.provide(read, bridge))
