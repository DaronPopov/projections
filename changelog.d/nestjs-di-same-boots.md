---
section: fixes
---

- **nestjs-di: every boot of the same commit keeps the same framework providers** (#PRNUM, reported in #880). With `include: application`, the extraction keeps your application's providers and the framework providers they inject, but it also followed what each newly kept framework provider injected, as far as the order of Nest's serialized graph happened to allow. Nest names the graph's edges by hashing IDs derived from class names, and a `mixin()` class (such as each `@nestjs/bullmq` queue's options holder) has a random name, so the order differed on every boot, and so did whether a queue's options, their holder and `BullModule.forRootAsync`'s configuration were kept. Only what the application's own providers inject is kept now, and the graph's injections are read in an order that doesn't depend on Nest's: an injected queue is kept, but not its options or their configuration (use `include: all` for those). IDs don't change.
