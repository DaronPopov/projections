---
description: Static extraction of Effect service wiring and Layers.
---

# Effect dependency injection extractor

The native wrapper registers `effect-di` and runs the bundled TypeScript helper.
The helper uses the application's installed compiler and Effect declarations to
produce `architecture/v0` with the `dependency-injection/v0` vocabulary.

See the [extractor guide](../../../docs/builtins/extractors/effect-di.md) for
supported wiring, setup, and static-analysis boundaries.
